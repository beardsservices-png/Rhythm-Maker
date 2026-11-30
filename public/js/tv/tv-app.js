// tv-app.js — BHS StudioView: the whole Studio from the sofa with a DualShock 4
// or the TV remote. Screens: Songs, Arrange, Patterns, Drum machine, Piano roll,
// Mixer, plus the transport strip and pop-up menus / sound pickers / an
// on-screen keyboard. Everything is drawn from the host's snapshot
// (TvClient.state()); every change is a command the Studio on the PC carries
// out, so the TV never keeps its own copy of the song.
//
// Buttons everywhere: ✕ do it · ○ back · □ mute · △ menu for the thing in focus ·
// L1/R1 previous/next track · L2/R2 change the value in focus · Options play/stop
// · Share next screen.
//
// Focus: every control has class "f" and a stable data-key. Arrows move to the
// nearest control in that direction. A redraw puts focus back on the same
// data-key. The piano-roll grid is one control with its own cursor.
//
// Written for older TV browser engines too: no ?. / ?? / class fields.

(() => {
  const $ = (id) => document.getElementById(id);
  const LET = ['A', 'B', 'C', 'D'];
  const OFF = -1;
  const SCREENS = ['songs', 'arrange', 'patterns', 'drums', 'piano', 'mixer'];
  const NOTE = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
  const BLACK = [1, 3, 6, 8, 10];
  const HIT_CYCLE = [0, 1, 2, 3, 22, 32, 42];
  const HIT_NAME = { 0: 'Off', 1: 'Soft', 2: 'Hit', 3: 'Accent', 22: 'Roll ×2', 32: 'Roll ×3', 42: 'Roll ×4',
                     21: 'Soft roll ×2', 31: 'Soft roll ×3', 41: 'Soft roll ×4', 23: 'Accent roll ×2', 33: 'Accent roll ×3', 43: 'Accent roll ×4' };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ── windows: which screens show, in what order, how wide — like the Studio's Windows menu ──
  const WINS = { songs: 'Songs', arrange: 'Arrange', patterns: 'Patterns', drums: 'Drum machine', piano: 'Piano roll', mixer: 'Mixer' };
  const WIN_W = { songs: 12, arrange: 12, patterns: 6, drums: 12, piano: 12, mixer: 6 };   // twelfths of the screen
  const PRESETS = [
    { id: 'one', label: 'One at a time', sub: 'the tabs switch screens' },
    { id: 'beat', label: 'Make a beat', sub: 'drum machine · patterns · mixer', wins: [['drums', 12], ['patterns', 6], ['mixer', 6]] },
    { id: 'song', label: 'Lay out the song', sub: 'arrange · patterns · mixer', wins: [['arrange', 12], ['patterns', 6], ['mixer', 6]] },
    { id: 'notes', label: 'Write notes', sub: 'piano roll · patterns · mixer', wins: [['piano', 12], ['patterns', 6], ['mixer', 6]] },
    { id: 'mix', label: 'Mix it', sub: 'mixer · arrange', wins: [['mixer', 12], ['arrange', 12]] },
    { id: 'all', label: 'Everything', sub: 'all six — scroll down', wins: [['arrange', 12], ['patterns', 6], ['mixer', 6], ['drums', 12], ['piano', 12], ['songs', 12]] }
  ];
  // Remembered on this TV only (browser storage): it's how this screen is laid out, not part of a song.
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* not remembered, still works */ } }
  };
  function cleanLayout(l) {
    if (!l || l.one || !Array.isArray(l.wins)) return { one: true, wins: [] };
    const seen = {};
    const wins = [];
    l.wins.forEach(w => { if (w && WINS[w.id] && !seen[w.id]) { seen[w.id] = true; wins.push({ id: w.id, w: Math.max(4, Math.min(12, Math.round(+w.w) || WIN_W[w.id])) }); } });
    return wins.length ? { one: false, wins: wins } : { one: true, wins: [] };
  }
  let layout = cleanLayout(store.get('bhs.tv.layout', null));
  let savedLayouts = (store.get('bhs.tv.layouts', []) || []).filter(x => x && typeof x.name === 'string').slice(0, 12);
  let arranging = false;
  const HERE = () => (TvClient.where() === 'tv' ? 'this TV' : 'the PC');
  let soundTrouble = false;
  const noteName = (m) => NOTE[m % 12] + (Math.floor(m / 12) - 1);

  let ws = 'arrange';
  let selTrack = null;
  let toastTimer = null;
  let catalog = null;          // instruments, kits, drums, library, templates — asked for once
  let songList = null;         // { names, current }
  let zoom = 1;
  // Sizes drawn by code follow the root font (the rem), like the CSS, so the TV's 960-px-at-2x
  // screen gets the same layout as a 1920 px one. Canvases draw at the screen's real pixels.
  const remPx = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const prGut = () => Math.round(3.2 * remPx());
  const DPR = () => Math.max(1, Math.min(3, window.devicePixelRatio || 1));
  let sawState = false;
  let wasStartOpen = false;
  let overlay = null;          // the open pop-up, if any
  const pr = { track: null, s: 0, m: 60, lo: 48, len: 4 };   // piano-roll cursor, view, new-note length

  // ── messages ──
  function toast(text, bad) {
    const t = $('toast');
    t.textContent = text; t.hidden = false; t.classList.toggle('bad', !!bad);
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, bad ? 6000 : 2500);
  }
  // Presses are queued and sent one at a time, in order. A payload can be a
  // function: it is worked out when its turn comes, from the newest picture of
  // the song, so two quick edits never undo each other.
  let chain = Promise.resolve();
  let queued = 0;
  function cmd(command, payload, opts) {
    if (queued >= 6) { toast('Still busy with the last few presses…', true); return Promise.resolve({ ok: false, error: { code: 'BUSY' } }); }
    queued++;
    const run = async () => {
      try {
        let p = typeof payload === 'function' ? payload() : payload;
        if (p === null) return { ok: false, error: { code: 'SKIPPED' } };
        let r = await TvClient.send(command, p, opts);
        if (!r.ok && r.error && r.error.code === 'REVISION_CONFLICT') {
          // The PC changed the song a moment ago and the new picture is on its way:
          // wait for it, work the edit out again, and try once more.
          await new Promise(res => setTimeout(res, 200));
          p = typeof payload === 'function' ? payload() : payload;
          if (p === null) return { ok: false, error: { code: 'SKIPPED' } };
          r = await TvClient.send(command, p, opts);
        }
        if (!r.ok && r.error && r.error.code !== 'BUSY') {
          toast(r.error.code === 'REVISION_CONFLICT' ? 'The song changed on the PC — showing the new version. Try again.' : r.error.message, true);
          if (r.error.code === 'REVISION_CONFLICT') TvClient.send('state.get');
        }
        return r;
      } finally { queued--; }
    };
    const out = chain.then(run, run);
    chain = out.catch(() => {});
    return out;
  }
  const edit = (command, payload) => cmd(command, payload, { edit: true });
  async function needCatalog() {
    if (catalog) return catalog;
    const r = await cmd('catalog.get');
    if (r.ok) catalog = r.payload;
    return catalog;
  }

  // ── connection banner ──
  const CONN = {
    offline: ['Reconnecting… editing is paused.', 'c-bad'],
    'host-offline': ['Waiting for the PC: open BHS Studio and press TV.', 'c-warn'],
    starting: ['Starting the Studio on this TV…', 'c-warn'],
    waiting: ['Connected — loading the song…', 'c-warn'],
    connected: ['Connected', 'c-ok']
  };
  function paintConn() {
    const st = TvClient.status();
    const c = $('conn'); c.textContent = CONN[st][0]; c.className = 'tv-conn ' + CONN[st][1];
    document.body.classList.toggle('noedit', st !== 'connected' && !!S());
    $('pcHint').hidden = !(st === 'host-offline' && TvClient.where() === 'pc');   // opened on the PC by mistake? one click to the Studio
    const w = $('where');
    if (w) {
      const tv = TvClient.where() === 'tv';
      w.textContent = tv ? (soundTrouble ? 'Sound: this TV ⚠ struggling' : 'Sound: this TV') : 'Sound: PC';
      w.className = 'tv-where' + (tv && soundTrouble ? ' bad' : '');
    }
  }

  // ── helpers over the snapshot ──
  const S = () => TvClient.state();
  const track = (id) => (S() ? S().tracks.find(t => t.id === id) || null : null);
  const chan = (id) => (S() ? S().mixer.channels.find(c => c.id === id) || null : null);
  const synths = () => (S() ? S().tracks.filter(t => t.kind === 'synth') : []);
  /** One entry per song bar: which letter plays, which section, and the bar inside that section. */
  function songCells(t) {
    const out = [];
    S().sections.forEach(sec => {
      const c = sec.cells[t.id] || [];
      for (let b = 0; b < sec.bars; b++) out.push({ v: c[b] == null ? OFF : c[b], sec: sec, barIn: b });
    });
    return out;
  }
  function sectionAtBar(bar) {
    let b = bar;
    const list = S().sections;
    for (let i = 0; i < list.length; i++) { if (b < list[i].bars) return { sec: list[i], index: i, barIn: b, start: bar - b }; b -= list[i].bars; }
    return null;
  }
  function msButtons(t, where) {
    const c = chan(t.id) || {};
    const heard = c.audible === false && !c.muted ? '<span class="quiet" title="Silent because another track is soloed">silent (solo)</span>' : '';
    return `<button class="f ms m${c.muted ? ' on' : ''}" data-key="${where}:m:${t.id}" data-act="mute" data-help="ms" data-track="${t.id}" aria-pressed="${!!c.muted}">M${c.muted ? ' muted' : ''}</button>` +
           `<button class="f ms s${c.soloed ? ' on' : ''}" data-key="${where}:s:${t.id}" data-act="solo" data-help="ms" data-track="${t.id}" aria-pressed="${!!c.soloed}">S${c.soloed ? ' solo' : ''}</button>${heard}`;
  }
  function nameButton(t, where, cls, extra) {
    return `<button class="f tname k-${t.kind}${cls ? ' ' + cls : ''}" data-key="${where}:t:${t.id}" data-act="trackmenu" data-track="${t.id}" data-help="track">${esc(t.name)}<small>${esc(t.sound)}${extra ? ' · ' + esc(extra) : ''}</small></button>`;
  }
  const COLORS = {};
  function color(name) {
    if (!COLORS[name]) COLORS[name] = getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#d99a3a';
    return COLORS[name];
  }
  const letterColor = (v) => color(['--amber', '--teal', '--blue', '--violet'][v] || '--amber');

  // ── transport strip ──
  // While a song plays only the position changes, about twice a second. Rebuilding the whole bar for that made
  // the TV re-measure the entire page each time (with six screens open that ate most of its processor and notes
  // went late, 30 Nov 2026), so a position-only change just swaps the counter's text.
  let transportSig = null;
  function paintTransport() {
    const s = S(); const el = $('transport');
    if (!s) { el.innerHTML = ''; transportSig = null; return; }
    const tr = s.transport;
    const sig = JSON.stringify([tr.playing, tr.mode, tr.bpm, tr.metronome, tr.loopSection, s.sections.map(x => x.id + ':' + x.name).join('|')]);
    const pos = el.querySelector('.tpos');
    if (sig === transportSig && pos) {
      const text = String(tr.position || '1.1');
      if (pos.textContent !== text) pos.textContent = text;
      paintPlayhead();
      return;
    }
    transportSig = sig;
    const loop = tr.loopSection ? (s.sections.find(x => x.id === tr.loopSection) || {}).name : null;
    const html =
      `<button class="f tplay${tr.playing ? ' on' : ''}" data-key="t:play" data-act="play">${tr.playing ? '■ Stop' : '▶ Play'}</button>` +
      `<span class="tpos" aria-label="Position">${esc(tr.position || '1.1')}</span>` +
      `<span class="tmode"><button class="f${tr.mode === 'pattern' ? ' on' : ''}" data-key="t:mp" data-act="mode" data-mode="pattern" data-help="mode">Loop parts</button>` +
      `<button class="f${tr.mode === 'song' ? ' on' : ''}" data-key="t:ms" data-act="mode" data-mode="song" data-help="mode">Play song</button></span>` +
      `<button class="f tbpm" data-key="t:bpm" data-act="bpm" data-help="bpm">BPM ${tr.bpm}</button>` +
      `<button class="f${tr.metronome ? ' on' : ''}" data-key="t:click" data-act="click" aria-pressed="${tr.metronome}">Click${tr.metronome ? ' on' : ''}</button>` +
      (loop ? `<button class="f on" data-key="t:loop" data-act="unloop">⟲ ${esc(loop)} ✕</button>` : '') +
      `<button class="f" data-key="t:undo" data-act="undo">↶ Undo</button>` +
      `<button class="f" data-key="t:redo" data-act="redo">↷ Redo</button>` +
      `<button class="f primary" data-key="t:save" data-act="save">Save</button>`;
    const key = focusKey();
    el.innerHTML = html;
    if (key && key.indexOf('t:') === 0 && !overlay) refocus(key);
    paintPlayhead();
  }
  function paintPlayhead() {
    const ph = $('playhead'); const s = S();
    if (!ph || !s) return;
    const tr = s.transport;
    const bar = parseInt(String(tr.position || '1').split('.')[0], 10) - 1;
    const show = tr.playing && tr.mode === 'song' && bar >= 0;
    if (ph.hidden !== !show) ph.hidden = !show;                      // only touch the page when something changed
    const left = (bar * +ph.dataset.px + +ph.dataset.x0) + 'px';
    if (show && ph.style.left !== left) ph.style.left = left;
  }

  // ════════════════ screens ════════════════
  const VIEWS = {};

  // ── Songs: templates, saved songs, save ──
  VIEWS.songs = function () {
    const s = S();
    if (!songList) { loadSongs(); }
    const cards = catalog ? catalog.templates.map(t =>
      `<button class="f card" data-key="so:tpl:${t.id}" data-act="tpl" data-id="${esc(t.id)}" data-help="song"><b>${esc(t.label)}</b><span>${esc(t.blurb)}</span></button>`).join('')
      : '<p class="note">Loading templates…</p>';
    const saved = !songList || songList.loading ? '<p class="note">Loading saved songs…</p>'
      : !songList.names.length ? '<p class="note">Nothing saved yet — make something and press Save.</p>'
      : songList.names.map((n, i) => `<button class="f song${n === s.project.name ? ' on' : ''}" data-key="so:s:${esc(n)}" data-act="open" data-i="${i}" data-help="song">${esc(n)}</button>`).join('');
    return `<div class="songs">${whereRow()}
      <div class="shead"><div><span class="note">Open on ${HERE()} now</span><h2>${esc(s.project.name)}</h2></div>
        <button class="f primary" data-key="so:save" data-act="save">Save</button>
        <button class="f" data-key="so:saveas" data-act="saveas">Save as a new name…</button>
        <button class="f" data-key="so:cont" data-act="continue" data-help="cont">Pick up the last session</button>
        <button class="f" data-key="so:refresh" data-act="refresh">↻ Refresh list</button></div>
      <h3>Start from a template</h3><div class="cards">${cards}</div>
      <h3>Saved songs</h3><div class="saved">${saved}</div></div>`;
  };
  function whereRow() {
    const tv = TvClient.where() === 'tv';
    return `<div class="where"><span class="note">The Studio runs, and the sound plays, on</span>` +
      `<button class="f${tv ? ' on' : ''}" data-key="wh:tv" data-act="where" data-where="tv" data-help="where" aria-pressed="${tv}">This TV</button>` +
      `<button class="f${tv ? '' : ' on'}" data-key="wh:pc" data-act="where" data-where="pc" data-help="where" aria-pressed="${!tv}">The PC</button></div>`;
  }
  async function loadSongs() {
    songList = { names: [], current: '', loading: true };
    const r = await cmd('project.list');
    songList = r.ok ? r.payload : { names: [], current: '' };
    if (ws === 'songs') render();
  }

  // ── Arrange: every bar of every track, with its hits / notes drawn in ──
  VIEWS.arrange = function (o) {
    const s = S(); const bars = Math.max(1, s.songBars);
    const u = remPx();
    const room = ((o && o.w) || window.innerWidth) - 20 * u;          // the bars share what the name column leaves
    const px = Math.round(Math.max(1.7 * u, Math.min(7.5 * u, room / bars)) * zoom);
    let secRow = '', x = 0;
    s.sections.forEach((sec, i) => {
      const looped = s.transport.loopSection === sec.id;
      secRow += `<button class="f sec${looped ? ' on' : ''}" style="left:${x * px}px;width:${sec.bars * px - 4}px" data-key="ar:sec:${sec.id}" data-act="secmenu" data-sec="${sec.id}" data-i="${i}" data-help="sec">${esc(sec.name)} · ${sec.bars}${looped ? ' ⟲' : ''}</button>`;
      x += sec.bars;
    });
    let nums = '';
    for (let b = 0; b < bars; b++) nums += `<span style="left:${b * px}px;width:${px}px">${b + 1}</span>`;
    const rows = s.tracks.map(t => {
      const cells = songCells(t);
      let btns = '';
      cells.forEach((c, b) => {
        const start = c.v >= 0 && (b === 0 || cells[b - 1].v !== c.v || c.barIn === 0);
        btns += `<button class="f cell${c.v >= 0 ? ' on' : ''}${start ? ' start' : ''}" style="left:${b * px}px;width:${px}px" data-key="ar:c:${t.id}:${b}" data-act="cell" data-track="${t.id}" data-bar="${b}" data-v="${c.v}" data-help="${t.kind === 'audio' ? 'cellaudio' : 'cell'}" aria-label="${esc(t.name)} bar ${b + 1}: ${c.v >= 0 ? (t.kind === 'audio' ? 'on' : LET[c.v]) : 'off'}">${start && t.kind !== 'audio' ? LET[c.v] : ''}</button>`;
      });
      return `<div class="arow${t.id === selTrack ? ' sel' : ''}"><div class="aname">${nameButton(t, 'ar')}${msButtons(t, 'ar')}</div>` +
             `<div class="alane" style="width:${bars * px}px"><canvas class="ticks" data-track="${t.id}" data-px="${px}" style="width:${bars * px}px" width="${bars * px}" height="10"></canvas>${btns}</div></div>`;
    }).join('');
    return `<div class="arr"><div class="ahead"><div class="aname"><button class="f" data-key="ar:zo" data-act="zoom" data-d="-1">Zoom −</button><button class="f" data-key="ar:zi" data-act="zoom" data-d="1">Zoom +</button></div>` +
           `<div class="alane" style="width:${bars * px}px"><div class="secs">${secRow}</div><div class="nums">${nums}</div></div></div>${rows}` +
           `<div id="playhead" class="playhead" data-px="${px}" data-x0="0" hidden></div></div>` +
           `<div class="afoot"><button class="f primary" data-key="ar:addtrack" data-act="addtrack">+ Add instrument</button>` +
           `<button class="f" data-key="ar:addsec" data-act="addsec">+ Add section</button>` +
           `<span class="note">✕ on a bar turns it on/off · L2/R2 change its letter · △ more</span></div>`;
  };
  function drawTicks() {
    const s = S(); if (!s) return;
    document.querySelectorAll('canvas.ticks').forEach(cv => {
      const t = track(cv.dataset.track); if (!t) return;
      const px = +cv.dataset.px; const h = cv.parentNode.clientHeight || 40;
      const dpr = DPR(), wCss = parseFloat(cv.style.width) || cv.width;
      cv.style.height = h + 'px'; cv.width = Math.round(wCss * dpr); cv.height = Math.round(h * dpr);
      const g = cv.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, wCss, h);
      const spb = s.stepsPerBar;
      let lo = 127, hi = 0;
      if (t.kind === 'synth') t.patterns.forEach(p => p.forEach(n => { lo = Math.min(lo, n.m); hi = Math.max(hi, n.m); }));
      const span = Math.max(6, hi - lo + 1);
      songCells(t).forEach((c, b) => {
        const x0 = b * px + 1, w = px - 2;
        if (c.v < 0) { g.fillStyle = 'rgba(233,225,204,0.04)'; g.fillRect(x0, 2, w, h - 4); return; }
        g.fillStyle = letterColor(c.v); g.globalAlpha = 0.85; g.fillRect(x0, 2, w, h - 4); g.globalAlpha = 1;
        if (!t.patterns) return;
        const p = t.patterns[c.v] || [];
        const pb = c.barIn % Math.max(1, t.bars);
        g.fillStyle = 'rgba(20,21,18,0.85)';
        if (t.kind === 'drum') {
          for (let k = 0; k < spb; k++) {
            const code = p[pb * spb + k]; if (!code) continue;
            const lv = code % 10 || 2;
            const th = (h - 8) * (lv === 1 ? 0.35 : lv === 3 ? 0.9 : 0.62);
            const tx = x0 + 2 + k * (w - 4) / spb;
            g.fillRect(tx, h - 4 - th, Math.max(2, (w - 4) / spb - 1), th);
          }
        } else {
          p.forEach(n => {
            const st = n.s - pb * spb; if (st + n.l <= 0 || st >= spb) return;
            const a = Math.max(0, st), e = Math.min(spb, st + n.l);
            const y = 4 + (h - 10) * (1 - (n.m - lo + 0.5) / span);
            g.fillRect(x0 + 2 + a * (w - 4) / spb, y - 1.5, Math.max(2, (e - a) * (w - 4) / spb - 1), 3);
          });
        }
      });
    });
    const ph = $('playhead'); const lane = document.querySelector('.arow .alane');
    if (ph && lane) { ph.dataset.x0 = lane.offsetLeft; paintPlayhead(); }
  }

  // ── Patterns: A–D per track ──
  VIEWS.patterns = function (o) {
    const s = S();
    const loop = s.transport.mode === 'pattern';
    const narrow = o && o.w && o.w < 60 * remPx();
    const hint = narrow
      ? `<p class="phint">✕ plays + edits a letter${loop ? '' : ' (switches to Loop parts)'} · △ more</p>`
      : loop
      ? '<p class="phint">✕ on a letter: play it and edit it · coloured = playing · underlined = editing · △ edit only, clear, copy</p>'
      : '<p class="phint">✕ on a letter plays it and edits it — that switches the top bar to <b>Loop parts</b>. Now <b>Play song</b> is on: the timeline decides what plays. △ edit only, clear, copy</p>';
    return hint + '<div class="plist">' + s.tracks.filter(t => t.kind !== 'audio').map(t => {
      const letters = LET.map((L, v) =>
        `<button class="f let v${v}${t.live === v ? ' live' : ''}${t.edit === v ? ' edit' : ''}${t.pending === v ? ' pend' : ''}${t.filled[v] ? '' : ' empty'}" data-key="pa:${t.id}:${v}" data-act="letter" data-track="${t.id}" data-v="${v}" data-help="letter" aria-pressed="${t.live === v}" aria-label="${esc(t.name)} pattern ${L}${t.filled[v] ? '' : ', empty'}${t.live === v ? ', plays in Loop parts' : ''}${t.edit === v ? ', editing' : ''}">` +
        `<span class="ll">${L}${t.live === v && loop ? ' ▶' : ''}</span>` +
        (t.filled[v] ? `<canvas class="lprev" data-track="${t.id}" data-v="${v}"></canvas>` : '<small>empty</small>') +
        (t.pending === v ? '<small>next bar</small>' : '') + '</button>').join('');
      return `<div class="prow${t.id === selTrack ? ' sel' : ''}"><div class="pname">${nameButton(t, 'pa', '', t.bars + (t.bars === 1 ? ' bar' : ' bars'))}</div><div class="plet">${letters}</div><div class="pms">${msButtons(t, 'pa')}</div></div>`;
    }).join('') + '</div>';
  };
  /** What's in each pattern, drawn small inside its letter: hits for drums, note lines for instruments. */
  function drawLetterPreviews() {
    const s = S(); if (!s) return;
    const spb = s.stepsPerBar;
    document.querySelectorAll('canvas.lprev').forEach(cv => {
      const t = track(cv.dataset.track); if (!t || !t.patterns) return;
      const v = +cv.dataset.v; const p = t.patterns[v] || [];
      const W = cv.clientWidth, H = cv.clientHeight; if (!W || !H) return;
      const dpr = DPR(); cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
      g.fillStyle = cv.parentNode.classList.contains('live') ? 'rgba(20,21,18,0.85)' : letterColor(v);
      const steps = Math.max(1, t.bars * spb);
      if (t.kind === 'drum') {
        const cw = W / steps;
        for (let k = 0; k < steps; k++) {
          const code = p[k]; if (!code) continue;
          const lv = code % 10 || 2; const h = H * (lv === 1 ? 0.4 : lv === 3 ? 1 : 0.7);
          g.fillRect(k * cw, H - h, Math.max(1.5, cw - 1), h);
        }
      } else {
        let lo = 127, hi = 0; p.forEach(n => { lo = Math.min(lo, n.m); hi = Math.max(hi, n.m); });
        const span = Math.max(6, hi - lo + 1);
        p.forEach(n => g.fillRect(n.s / steps * W, (1 - (n.m - lo + 0.5) / span) * (H - 3), Math.max(2, n.l / steps * W - 1), 3));
      }
    });
  }

  // ── Drum machine ──
  function stepGlyph(code) {
    if (!code) return '';
    const roll = Math.floor(code / 10), lv = code % 10;
    return (roll > 1 ? '×' + roll : lv === 3 ? '●' : lv === 1 ? '·' : '');
  }
  VIEWS.drums = function () {
    const s = S(); const drums = s.tracks.filter(t => t.kind === 'drum');
    const kitLabel = catalog ? ((catalog.kits.find(k => k.id === s.kit) || {}).label || s.kit) : s.kit;
    const head = `<div class="dhead"><button class="f" data-key="dr:kit" data-act="kit" data-help="kit">Kit: ${esc(kitLabel)}</button>` +
      `<button class="f" data-key="dr:swing" data-act="swing" data-help="swing">Swing ${Math.round((s.swing || 0) * 100)}%</button>` +
      `<button class="f primary" data-key="dr:add" data-act="addtrack" data-kind="drum">+ Add drum lane</button></div>`;
    if (!drums.length) return head + '<p class="empty">This song has no drum lanes yet.</p>';
    const spb = s.stepsPerBar;
    return head + '<div class="dgrid">' + drums.map(t => {
      const v = t.edit; const steps = t.patterns[v] || [];
      const lets = LET.map((L, i) => `<button class="f dl v${i}${i === v ? ' on' : ''}" data-key="dr:l:${t.id}:${i}" data-act="letter" data-track="${t.id}" data-v="${i}" data-help="letter">${L}</button>`).join('');
      const cells = steps.map((code, i) =>
        `<button class="f step lv${code ? (code % 10 || 2) : 0}${code >= 20 ? ' roll' : ''}${i % 4 === 0 ? ' beat' : ''}${i % spb === 0 && i ? ' bar' : ''}" data-key="dr:${t.id}:${i}" data-act="step" data-track="${t.id}" data-v="${v}" data-i="${i}" data-code="${code}" data-help="step" aria-pressed="${code > 0}" aria-label="${esc(t.name)} step ${i + 1}: ${HIT_NAME[code] || 'Hit'}">${stepGlyph(code)}</button>`).join('');
      return `<div class="drow${t.id === selTrack ? ' sel' : ''}${t.lockLane ? ' locked' : ''}"><div class="dname">${nameButton(t, 'dr')}</div><div class="dls">${lets}</div><div class="dms">${msButtons(t, 'dr')}</div><div class="steps" style="--n:${Math.min(steps.length, 32)}">${cells}</div></div>`;
    }).join('') + '</div><p class="note">✕ hit on/off · L2/R2 soft → hit → accent → rolls · △ hit types · letters pick which pattern you edit (and hear).</p>';
  };

  // ── Piano roll ──
  function prTrack() {
    const list = synths(); if (!list.length) return null;
    let t = track(pr.track);
    if (!t || t.kind !== 'synth') { t = track(selTrack); if (!t || t.kind !== 'synth') t = list[0]; prUse(t.id); }
    return t;
  }
  /** Switch the piano roll to a track and look where its notes are. */
  function prUse(id) {
    if (pr.track === id && pr.seen) return;
    pr.track = id; pr.seen = true;
    const t = track(id); if (!t || t.kind !== 'synth') return;
    const all = [];
    t.patterns.forEach(p => p.forEach(n => all.push(n.m)));
    all.sort((a, b) => a - b);
    pr.m = all.length ? all[Math.floor(all.length / 2)] : 60;
    pr.lo = pr.m - 12; pr.s = 0;
  }
  VIEWS.piano = function () {
    const t = prTrack();
    if (!t) return '<p class="empty">No instruments with notes yet.</p><div class="afoot"><button class="f primary" data-key="pr:add" data-act="addtrack" data-kind="synth">+ Add instrument</button></div>';
    const v = t.edit;
    const tabs = synths().map(x => `<button class="f prt k-synth${x.id === t.id ? ' on' : ''}" data-key="pr:t:${x.id}" data-act="prtrack" data-track="${x.id}" data-help="prtrack">${esc(x.name)}</button>`).join('');
    const lets = LET.map((L, i) => `<button class="f dl v${i}${i === v ? ' on' : ''}" data-key="pr:l:${i}" data-act="letter" data-track="${t.id}" data-v="${i}" data-help="letter">${L}</button>`).join('');
    return `<div class="prhead"><div class="prts">${tabs}</div></div>
      <div class="prbar">${lets}
        <button class="f" data-key="pr:sound" data-act="sound" data-track="${t.id}">Sound: ${esc(t.sound)}</button>
        <button class="f" data-key="pr:bars" data-act="bars" data-track="${t.id}" data-help="bars">Length ${t.bars} bar${t.bars === 1 ? '' : 's'}</button>
        <button class="f" data-key="pr:len" data-act="prlen" data-help="prlen">New notes: ${lenName(pr.len)}</button>
        ${msButtons(t, 'pr')}</div>
      <div class="f prgrid" tabindex="0" data-key="pr:grid" data-act="prgrid" data-track="${t.id}" data-help="prgrid" role="grid" aria-label="Piano roll"><canvas id="prc"></canvas></div>
      <div class="prinfo" id="prinfo"></div>`;
  };
  function lenName(l) { return ({ 1: '1/16', 2: '1/8', 3: '3/16', 4: '1/4 (a beat)', 6: '3/8', 8: '1/2 bar', 12: '3/4 bar', 16: '1 bar' })[l] || (l + ' steps'); }
  function noteAt(t, s, m) {
    const p = t.patterns[t.edit] || [];
    for (let i = 0; i < p.length; i++) if (p[i].m === m && p[i].s <= s && s < p[i].s + p[i].l) return i;
    return -1;
  }
  function drawPiano() {
    const cv = $('prc'); const t = prTrack(); if (!cv || !t) return;
    const box = cv.parentNode;
    const W = box.clientWidth, H = box.clientHeight;
    const dpr = DPR();
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const rows = 24, gut = prGut(), steps = t.bars * S().stepsPerBar;
    pr.s = Math.max(0, Math.min(steps - 1, pr.s));
    if (pr.m < pr.lo) pr.lo = pr.m; if (pr.m > pr.lo + rows - 1) pr.lo = pr.m - rows + 1;
    pr.lo = Math.max(12, Math.min(108 - rows + 1, pr.lo));
    const rh = H / rows, cw = (W - gut) / steps;
    const yOf = (m) => H - (m - pr.lo + 1) * rh;
    for (let r = 0; r < rows; r++) {
      const m = pr.lo + r, y = yOf(m);
      g.fillStyle = BLACK.indexOf(m % 12) >= 0 ? 'rgba(0,0,0,0.35)' : 'rgba(233,225,204,0.05)';
      g.fillRect(gut, y, W - gut, rh - 1);
      g.fillStyle = m % 12 === 0 ? '#e9e1cc' : 'rgba(233,225,204,0.45)';
      g.font = Math.round(Math.min(0.9 * remPx(), rh * 0.75)) + 'px monospace';
      if (m % 12 === 0 || m === pr.m) g.fillText(noteName(m), 4, y + rh * 0.78);
    }
    for (let k = 0; k <= steps; k++) {
      g.fillStyle = k % 16 === 0 ? 'rgba(233,225,204,0.55)' : k % 4 === 0 ? 'rgba(233,225,204,0.22)' : 'rgba(233,225,204,0.07)';
      g.fillRect(gut + k * cw, 0, k % 16 === 0 ? 2 : 1, H);
    }
    const focused = document.activeElement === box;
    if (focused) {
      g.fillStyle = 'rgba(233,225,204,0.08)';
      g.fillRect(gut, yOf(pr.m), W - gut, rh);
      g.fillRect(gut + pr.s * cw, 0, cw, H);
    }
    (t.patterns[t.edit] || []).forEach(n => {
      if (n.m < pr.lo || n.m >= pr.lo + rows) return;
      g.fillStyle = letterColor(t.edit);
      g.fillRect(gut + n.s * cw + 1, yOf(n.m) + 1, Math.max(3, n.l * cw - 2), rh - 3);
      g.fillStyle = 'rgba(20,21,18,0.6)';
      g.fillRect(gut + n.s * cw + 1, yOf(n.m) + 1, 3, rh - 3);
    });
    if (focused) {
      g.strokeStyle = '#ffffff'; g.lineWidth = 3;
      g.strokeRect(gut + pr.s * cw + 1.5, yOf(pr.m) + 1.5, Math.max(4, cw - 3), rh - 3);
    }
    const i = noteAt(t, pr.s, pr.m);
    const bar = Math.floor(pr.s / 16) + 1, beat = Math.floor((pr.s % 16) / 4) + 1, six = pr.s % 4 + 1;
    $('prinfo').textContent = `${noteName(pr.m)} · bar ${bar} beat ${beat}.${six} · ` +
      (i >= 0 ? `note here, ${lenName(t.patterns[t.edit][i].l)} long — ✕ removes it, L2/R2 shorter / longer` : `empty — ✕ adds a ${lenName(pr.len)} note`) +
      ` · pattern ${LET[t.edit]}${t.edit !== t.live && S().transport.mode === 'pattern' ? ` (playing ${LET[t.live]})` : ''}`;
  }
  function prMove(dir) {
    const t = prTrack(); if (!t) return false;
    const steps = t.bars * S().stepsPerBar;
    if (dir === 'left') { if (pr.s === 0) return false; pr.s--; }
    if (dir === 'right') { if (pr.s >= steps - 1) return false; pr.s++; }
    if (dir === 'up') { if (pr.m >= 108) return false; pr.m++; }
    if (dir === 'down') { if (pr.m <= 12) return false; pr.m--; }
    drawPiano();
    return true;
  }
  function prToggle() {
    const t0 = prTrack(); if (!t0) return;
    const at = { s: pr.s, m: pr.m, len: pr.len, track: t0.id };
    return edit('notes.set', () => {
      const t = track(at.track); if (!t || t.kind !== 'synth') return null;
      const notes = (t.patterns[t.edit] || []).map(n => ({ s: n.s, m: n.m, l: n.l, vel: n.vel }));
      const i = noteAt(t, at.s, at.m);
      const steps = t.bars * S().stepsPerBar;
      if (i >= 0) notes.splice(i, 1);
      else notes.push({ s: at.s, m: at.m, l: Math.max(1, Math.min(at.len, steps - at.s)) });
      return { track: t.id, v: t.edit, notes: notes, audition: i >= 0 ? undefined : at.m };
    });
  }
  function prResize(sign) {
    const t = prTrack(); if (!t) return;
    if (noteAt(t, pr.s, pr.m) < 0) { setLen(sign); return; }
    const at = { s: pr.s, m: pr.m, track: t.id };
    return edit('notes.set', () => {
      const tt = track(at.track); if (!tt) return null;
      const i = noteAt(tt, at.s, at.m); if (i < 0) return null;
      const steps = tt.bars * S().stepsPerBar;
      const notes = tt.patterns[tt.edit].map(n => ({ s: n.s, m: n.m, l: n.l, vel: n.vel }));
      const n = notes[i];
      const l = Math.max(1, Math.min(steps - n.s, n.l + sign));
      if (l === n.l) return null;
      n.l = l;
      if (pr.track === at.track && pr.m === at.m && pr.s >= n.s + l) pr.s = n.s + l - 1;
      return { track: tt.id, v: tt.edit, notes: notes };
    });
  }
  const LENS = [1, 2, 3, 4, 6, 8, 12, 16];
  function setLen(sign) {
    const i = LENS.indexOf(pr.len);
    pr.len = LENS[Math.max(0, Math.min(LENS.length - 1, (i < 0 ? 3 : i) + sign))];
    toast('New notes: ' + lenName(pr.len));
    const b = document.querySelector('[data-key="pr:len"]'); if (b) b.textContent = 'New notes: ' + lenName(pr.len);
    drawPiano();
  }
  function transpose(t, by) {
    if (!t || !(t.patterns[t.edit] || []).length) return toast('This pattern has no notes yet.');
    pr.m = Math.max(12, Math.min(108, pr.m + by));
    return edit('notes.set', () => {
      const tt = track(t.id); if (!tt) return null;
      return { track: tt.id, v: tt.edit, notes: (tt.patterns[tt.edit] || []).map(n => ({ s: n.s, m: Math.max(0, Math.min(127, n.m + by)), l: n.l, vel: n.vel })) };
    });
  }

  // ── Mixer ──
  VIEWS.mixer = function () {
    const s = S();
    const strips = s.tracks.map(t => {
      const c = chan(t.id); if (!c) return '';
      const pct = Math.round(c.volume * 100);
      const pan = Math.round((c.pan || 0) * 100);
      return `<div class="mstrip${t.id === selTrack ? ' sel' : ''}">${nameButton(t, 'mx', 'mname')}` +
             `<button class="f pan" data-key="mx:p:${t.id}" data-act="pan" data-track="${t.id}" data-help="pan" aria-label="${esc(t.name)} pan">${pan === 0 ? 'C' : pan < 0 ? 'L' + (-pan) : 'R' + pan}</button>` +
             `<button class="f fader" data-key="mx:v:${t.id}" data-act="vol" data-track="${t.id}" data-help="fader" aria-label="${esc(t.name)} volume ${pct}%"><span class="fill" style="height:${Math.min(100, c.volume / 1.5 * 100)}%"></span><span class="val">${pct}%</span></button>` +
             `<div class="mms">${msButtons(t, 'mx')}</div></div>`;
    }).join('');
    const mp = Math.round(s.mixer.master * 100);
    const master = `<div class="mstrip master"><div class="mname">Master</div><div class="pan blank"></div>` +
      `<button class="f fader" data-key="mx:master" data-act="master" data-help="fader" aria-label="Master volume ${mp}%"><span class="fill" style="height:${Math.min(100, s.mixer.master / 1.5 * 100)}%"></span><span class="val">${mp}%</span></button></div>`;
    return `<div class="mixer">${strips}${master}</div><div class="mfoot"><button class="f" data-key="mx:clear" data-act="clearsolo">Clear solo</button><span class="note">L2/R2 move the fader or pan in focus.</span></div>`;
  };

  // ════════════════ pop-ups: menus, pickers, on-screen keyboard ════════════════
  // groups: [{ label, items: [{ label, sub, on, run, keep }] }]. ✕ runs an item
  // (and closes unless keep), ○ closes. Focus stays inside while it is open.
  function openMenu(title, groups, opts) {
    const back = focusKey();
    overlay = { kind: 'menu', title: title, groups: groups, items: [], back: back, opts: opts || {} };
    paintOverlay();
  }
  function paintOverlay(keepKey) {
    const o = overlay; const box = $('overlay');
    if (!o) { box.hidden = true; box.innerHTML = ''; document.body.classList.remove('ovopen'); return; }
    document.body.classList.add('ovopen');
    box.hidden = false;
    if (o.kind === 'osk') return paintKeyboard(keepKey);
    o.items = [];
    let html = `<div class="ov${o.opts.wide ? ' wide' : ''}"><h2>${esc(o.title)}</h2>${o.opts.text ? `<p>${esc(o.opts.text)}</p>` : ''}<div class="ovbody">`;
    o.groups.forEach((g, gi) => {
      if (!g.items.length) return;
      html += (g.label ? `<h3>${esc(g.label)}</h3>` : '') + `<div class="ovgrid${o.opts.list ? ' list' : ''}">`;
      g.items.forEach(it => {
        const i = o.items.push(it) - 1;
        html += `<button class="f ovi${it.on ? ' on' : ''}${it.danger ? ' danger' : ''}" data-key="ov:${gi}:${esc(it.key || it.label)}" data-act="ov" data-i="${i}" data-help="ov">${esc(it.label)}${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</button>`;
      });
      html += '</div>';
    });
    html += `</div><p class="note">✕ choose · ○ close</p></div>`;
    box.innerHTML = html;
    const k = keepKey && box.querySelector(`[data-key="${CSS.escape(keepKey)}"]`);
    focus(k || box.querySelector('.ovi.on') || box.querySelector('.ovi'));
  }
  function closeOverlay() {
    const o = overlay; overlay = null; paintOverlay();
    if (o && o.back) refocus(o.back); else focus(document.querySelector('#main .f') || document.querySelector('.nav.on'));
  }
  async function runItem(i) {
    const o = overlay; if (!o) return;
    const it = o.items[i]; if (!it) return;
    if (!it.keep) closeOverlay();
    if (it.run) await it.run();
    if (it.keep && overlay === o) {
      if (o.refresh) o.groups = o.refresh();
      paintOverlay(focusKey());
    }
  }
  function confirmBox(title, text, yes, run) {
    openMenu(title, [{ items: [{ label: yes, run: run, danger: true }, { label: 'Cancel' }] }], { text: text });
  }

  // On-screen keyboard: arrows + ✕ type, L2 = backspace, R2 = space, Options… no: Options still plays.
  const OSK_ROWS = ['1234567890', 'QWERTYUIOP', 'ASDFGHJKL\'', 'ZXCVBNM-.&'];
  function openKeyboard(title, initial, done) {
    const back = focusKey();
    overlay = { kind: 'osk', title: title, text: String(initial || ''), lower: true, done: done, back: back };
    paintOverlay();
  }
  function paintKeyboard(keepKey) {
    const o = overlay; const box = $('overlay');
    const keys = OSK_ROWS.map((row, r) => '<div class="okrow">' + row.split('').map(ch => {
      const c = o.lower ? ch.toLowerCase() : ch;
      return `<button class="f ok" data-key="ok:${r}:${ch}" data-act="osk" data-ch="${esc(c)}">${esc(c)}</button>`;
    }).join('') + '</div>').join('');
    box.innerHTML = `<div class="ov osk"><h2>${esc(o.title)}</h2><div class="okshow">${esc(o.text)}<span class="caret">▏</span></div>${keys}
      <div class="okrow"><button class="f ok wide" data-key="ok:shift" data-act="osk" data-ch="shift">${o.lower ? 'ABC' : 'abc'}</button>
      <button class="f ok wide2" data-key="ok:space" data-act="osk" data-ch=" ">Space</button>
      <button class="f ok wide" data-key="ok:bs" data-act="osk" data-ch="bs">⌫ Delete</button>
      <button class="f ok wide" data-key="ok:clear" data-act="osk" data-ch="clear">Clear</button>
      <button class="f ok wide primary" data-key="ok:done" data-act="osk" data-ch="done">Done ✓</button></div>
      <p class="note">✕ type · L2 delete · R2 space · ○ cancel</p></div>`;
    focus(box.querySelector(`[data-key="${CSS.escape(keepKey || 'ok:1:Q')}"]`) || box.querySelector('.ok'));
  }
  function oskKey(ch) {
    const o = overlay; if (!o || o.kind !== 'osk') return;
    const key = focusKey();
    if (ch === 'done') { const text = o.text.trim(); if (!text) return toast('Type a name first.', true); const fn = o.done; closeOverlay(); fn(text); return; }
    if (ch === 'shift') o.lower = !o.lower;
    else if (ch === 'bs') o.text = o.text.slice(0, -1);
    else if (ch === 'clear') o.text = '';
    else if (o.text.length < 60) { o.text += ch; }
    const k = key && key.indexOf('ok:') === 0 ? key : null;
    paintKeyboard(k);
  }

  // ── what △ opens, per kind of control ──
  function trackMenu(t) {
    const groups = [{ items: [
      { label: 'Change sound…', run: () => soundPicker(t.id) },
      { label: 'Hear it', keep: true, run: () => cmd('track.preview', { track: t.id }) }
    ] }];
    if (t.kind !== 'audio') {
      groups[0].items.push({ label: 'Edit its pattern', sub: LET[t.edit], run: () => openEditor(t.id) });
      groups.push({ label: 'Pattern length', items: [1, 2, 4].map(b => ({ label: b + (b === 1 ? ' bar' : ' bars'), key: 'b' + b, on: t.bars === b, run: () => cmd('track.setBars', { track: t.id, bars: b }) })) });
    }
    groups.push({ label: 'Track', items: [
      { label: 'Move up', keep: true, run: () => cmd('track.move', { track: t.id, dir: -1 }) },
      { label: 'Move down', keep: true, run: () => cmd('track.move', { track: t.id, dir: 1 }) },
      { label: 'Delete track…', danger: true, run: () => confirmBox(`Delete "${t.name}"?`, 'Its patterns and timeline bars go too. Undo brings it back.', 'Delete it', () => edit('track.remove', { track: t.id })) }
    ] });
    openMenu(t.name + ' — ' + t.sound, groups);
  }
  function letterMenu(t, v) {
    const others = [0, 1, 2, 3].filter(x => x !== v);
    openMenu(`${t.name} — pattern ${LET[v]}`, [
      { items: [
        { label: 'Play it', sub: 'and edit it', run: () => pickLetter(t.id, v) },
        { label: 'Edit it', sub: 'keep what plays', run: () => cmd('pattern.edit', { track: t.id, v: v }).then(r => { if (r.ok) openEditor(t.id); }) },
        { label: 'Clear it…', danger: true, run: () => confirmBox(`Clear ${t.name} ${LET[v]}?`, 'Every hit or note in it goes. Locked ones stay. Undo brings them back.', 'Clear it', () => edit('pattern.clear', { track: t.id, v: v })) }
      ] },
      { label: `Copy ${LET[v]} onto…`, items: others.map(to => ({ label: LET[to], key: 'c' + to, sub: t.filled[to] ? 'replaces it' : 'empty', run: () => edit('pattern.copy', { track: t.id, from: v, to: to }) })) }
    ]);
  }
  function cellMenu(t, bar, v) {
    const loc = sectionAtBar(bar); if (!loc) return;
    const sec = loc.sec;
    const audio = t.kind === 'audio';
    const choices = audio ? [{ v: 0, label: 'On' }, { v: OFF, label: 'Off' }] : LET.map((L, i) => ({ v: i, label: L })).concat([{ v: OFF, label: 'Nothing' }]);
    const groups = [
      { label: `Bar ${bar + 1} plays`, items: choices.map(c => ({ label: c.label, key: 'b' + c.v, on: c.v === v, run: () => edit('arrange.setCells', { edits: [{ track: t.id, bar: bar, v: c.v }] }) })) },
      { label: `All of "${sec.name}" plays`, items: choices.map(c => ({ label: c.label, key: 's' + c.v, run: () => edit('section.setTrack', { section: sec.id, track: t.id, v: c.v }) })) },
      { label: 'More', items: [
        { label: `Fill to the end of "${sec.name}"`, sub: v >= 0 ? (audio ? 'on' : 'with ' + LET[v]) : 'with nothing', run: () => {
          const edits = []; for (let b = bar; b < loc.start + sec.bars; b++) edits.push({ track: t.id, bar: b, v: v });
          return edit('arrange.setCells', { edits: edits });
        } },
        { label: 'Copy this bar to the next', run: () => edit('arrange.setCells', { edits: [{ track: t.id, bar: bar + 1, v: v }] }) }
      ] }
    ];
    if (!audio && v >= 0) groups[2].items.push({ label: `Edit pattern ${LET[v]}`, run: () => cmd('pattern.edit', { track: t.id, v: v }).then(r => { if (r.ok) openEditor(t.id); }) });
    groups[2].items.push({ label: S().transport.loopSection === sec.id ? 'Stop looping this section' : `Loop "${sec.name}"`, run: () => cmd('transport.loopSection', { section: S().transport.loopSection === sec.id ? null : sec.id }) });
    openMenu(`${t.name} · bar ${bar + 1}`, groups);
  }
  function sectionMenu(secId) {
    const s = S(); const i = s.sections.findIndex(x => x.id === secId); if (i < 0) return;
    const sec = s.sections[i];
    const looped = s.transport.loopSection === sec.id;
    const menu = () => {
      const cur = S().sections.find(x => x.id === secId) || sec;
      return [
        { items: [
          { label: looped ? 'Stop looping it' : 'Loop it', run: () => cmd('transport.loopSection', { section: looped ? null : sec.id }) },
          { label: 'Rename…', run: () => openKeyboard('Rename the section', cur.name, (name) => cmd('section.rename', { section: sec.id, name: name.slice(0, 24) })) }
        ] },
        { label: `Length — ${cur.bars} bar${cur.bars === 1 ? '' : 's'}`, items: [
          { label: '− 1 bar', keep: true, run: () => cmd('section.setBars', { section: sec.id, bars: Math.max(1, cur.bars - 1) }) },
          { label: '+ 1 bar', keep: true, run: () => cmd('section.setBars', { section: sec.id, bars: Math.min(64, cur.bars + 1) }) }
        ].concat([2, 4, 8, 16].map(b => ({ label: b + ' bars', key: 'l' + b, on: cur.bars === b, keep: true, run: () => cmd('section.setBars', { section: sec.id, bars: b }) }))) },
        { label: 'Song', items: [
          { label: 'Duplicate it', run: () => cmd('section.duplicate', { index: i }) },
          { label: 'Add a new section after', run: () => cmd('section.add', { after: i }) },
          { label: 'Move earlier', run: () => cmd('section.move', { index: i, dir: -1 }) },
          { label: 'Move later', run: () => cmd('section.move', { index: i, dir: 1 }) },
          { label: 'Delete it…', danger: true, run: () => confirmBox(`Delete "${sec.name}"?`, 'Its bars leave the song. Undo brings it back.', 'Delete it', () => edit('section.remove', { index: i })) }
        ] }
      ];
    };
    openMenu(`Section "${sec.name}"`, menu());
    overlay.refresh = menu;
  }
  function stepMenu(d) {
    const cur = +d.code;
    openMenu('Hit type', [
      { items: [0, 1, 2, 3].map(c => ({ label: HIT_NAME[c], key: 'h' + c, on: c === cur, run: () => edit('drums.setStep', { track: d.track, v: +d.v, i: +d.i, code: c }) })) },
      { label: 'Rolls (2–4 quick hits in one step)', items: [22, 32, 42, 21, 31, 41, 23, 33, 43].map(c => ({ label: HIT_NAME[c], key: 'h' + c, on: c === cur, run: () => edit('drums.setStep', { track: d.track, v: +d.v, i: +d.i, code: c }) })) }
    ]);
  }
  function pianoMenu(t) {
    openMenu(`${t.name} — pattern ${LET[t.edit]}`, [
      { label: 'New note length', items: LENS.map(l => ({ label: lenName(l), key: 'n' + l, on: l === pr.len, run: () => { pr.len = l; render(); } })) },
      { label: 'Move the whole pattern', items: [
        { label: 'Up a semitone', keep: true, run: () => transpose(track(t.id), 1) },
        { label: 'Down a semitone', keep: true, run: () => transpose(track(t.id), -1) },
        { label: 'Up an octave', keep: true, run: () => transpose(track(t.id), 12) },
        { label: 'Down an octave', keep: true, run: () => transpose(track(t.id), -12) }
      ] },
      { label: 'View', items: [
        { label: 'Jump up an octave', run: () => { pr.m = Math.min(108, pr.m + 12); pr.lo += 12; render(); } },
        { label: 'Jump down an octave', run: () => { pr.m = Math.max(12, pr.m - 12); pr.lo -= 12; render(); } },
        { label: 'Back to the start', run: () => { pr.s = 0; render(); } }
      ] },
      { label: 'Pattern', items: [
        { label: 'Change sound…', run: () => soundPicker(t.id) },
        { label: 'Clear it…', danger: true, run: () => confirmBox(`Clear ${t.name} ${LET[t.edit]}?`, 'Every note goes. Locked notes stay. Undo brings them back.', 'Clear it', () => edit('pattern.clear', { track: t.id, v: t.edit })) }
      ].concat([0, 1, 2, 3].filter(x => x !== t.edit).map(to => ({ label: `Copy to ${LET[to]}`, key: 'c' + to, run: () => edit('pattern.copy', { track: t.id, from: t.edit, to: to }) }))) }
    ]);
  }
  async function soundPicker(trackId) {
    const cat = await needCatalog(); const t = track(trackId);
    if (!cat || !t) return;
    const build = () => {
      const tt = track(trackId) || t;
      if (tt.kind === 'synth') {
        const groups = [];
        cat.instruments.forEach(x => {
          let g = groups.find(q => q.label === x.group);
          if (!g) { g = { label: x.group, items: [] }; groups.push(g); }
          g.items.push({ label: x.label, key: x.id, on: x.id === tt.instrument, keep: true, run: () => cmd('track.setInstrument', { track: trackId, instrument: x.id }) });
        });
        return groups;
      }
      if (tt.kind === 'drum') {
        const groups = cat.kits.map(k => ({ label: k.label, items: cat.roles.map(r => ({ label: r.label, key: k.id + '|' + r.id, sub: k.label, on: tt.sound === k.label + ' · ' + r.label, keep: true,
          run: () => cmd('track.setDrumSound', { track: trackId, kit: k.id, role: r.id }) })) }));
        cat.library.forEach(g => groups.push({ label: 'Library — ' + g.group, items: g.items.map(it => ({ label: it.label, key: 'lib|' + it.id, sub: it.loop ? 'loop' : '', on: tt.sound === it.id, keep: true,
          run: () => cmd('track.setDrumSound', { track: trackId, kit: 'lib', role: it.id }, { timeout: 20000 }) })) }));
        return groups;
      }
      return [{ items: [{ label: 'A recording keeps its own sound.' }] }];
    };
    openMenu(`Sound for ${t.name} — ✕ to hear and use it`, build(), { wide: true });
    overlay.refresh = build;
  }
  async function addTrackPicker(kind) {
    const cat = await needCatalog(); if (!cat) return;
    const done = (r) => { if (r && r.ok && r.payload.track) { selTrack = r.payload.track; pr.seen = false; pr.track = null; toast('Added.'); render(); } };
    const groups = [];
    if (kind !== 'synth') groups.push({ label: 'Drum lane (current kit)', items: cat.roles.map(r => ({ label: r.label, key: 'd|' + r.id, run: () => cmd('track.add', { kind: 'drum', role: r.id }).then(done) })) });
    if (kind !== 'drum') {
      cat.instruments.forEach(x => {
        let g = groups.find(q => q.label === x.group);
        if (!g) { g = { label: x.group, items: [] }; groups.push(g); }
        g.items.push({ label: x.label, key: x.id, run: () => cmd('track.add', { kind: 'synth', instrument: x.id }).then(done) });
      });
    }
    if (kind !== 'synth') cat.library.forEach(g => groups.push({ label: 'Sound library — ' + g.group, items: g.items.map(it => ({ label: it.label, key: 'l|' + it.id, sub: it.loop ? 'loop' : '', run: () => cmd('track.add', { kind: 'lib', id: it.id }, { timeout: 20000 }).then(done) })) }));
    openMenu(kind === 'drum' ? 'Add a drum lane' : kind === 'synth' ? 'Add an instrument' : 'Add an instrument or drum lane', groups, { wide: true });
  }
  async function kitPicker() {
    const cat = await needCatalog(); if (!cat) return;
    openMenu('Drum kit — every lane that uses the kit changes', [{ items: cat.kits.map(k => ({ label: k.label, key: k.id, on: k.id === S().kit, keep: true, run: () => cmd('project.setKit', { kit: k.id }) })) }]);
    overlay.refresh = () => [{ items: cat.kits.map(k => ({ label: k.label, key: k.id, on: k.id === S().kit, keep: true, run: () => cmd('project.setKit', { kit: k.id }) })) }];
  }
  function openEditor(trackId) {
    const t = track(trackId); if (!t) return;
    selTrack = t.id;
    if (t.kind === 'synth') { prUse(t.id); showWin('piano'); }
    else if (t.kind === 'drum') showWin('drums');
    else return;
    render();
    focus(document.querySelector(t.kind === 'synth' ? '.prgrid' : `[data-key^="dr:${CSS.escape(t.id)}:"]`) || document.querySelector('#main .f'));
  }

  // ── songs: open, templates, save ──
  function openSong(name) {
    confirmBox(`Open "${name}"?`, `It replaces the song open on ${HERE()}. Save that first if you want to keep it.`, 'Open it', async () => {
      toast(`Opening on ${HERE()}…`);
      const r = await cmd('project.open', { name: name }, { timeout: 45000 });
      if (r.ok) { toast(`Opened "${name}".`); toArrange(); }
    });
  }
  function openTemplate(id) {
    const t = (catalog && catalog.templates.find(x => x.id === id)) || { label: id };
    confirmBox(`Start from ${t.label}?`, `It replaces the song open on ${HERE()}. Save that first if you want to keep it.`, 'Start it', async () => {
      const r = await cmd('project.template', { id: id }, { timeout: 20000 });
      if (r.ok) { toast(`${t.label} loaded — press Options to play.`); toArrange(); }
    });
  }
  /** After a song opens: Arrange (the tab, or its window if it's showing). */
  function toArrange() {
    if (layout.one) ws = 'arrange';
    render();
    focus(document.querySelector('.win[data-win="arrange"] .wbody .f') || document.querySelector('#main .f'));
  }
  async function saveAs(name) {
    const r = await cmd('project.list');
    const names = r.ok ? r.payload.names : [];
    const go = async (replace) => {
      toast('Saving…');
      const s = await cmd('project.save', { name: name, replace: replace }, { timeout: 45000 });
      if (s.ok) { toast(`Saved "${s.payload.name}".`); songList = null; if (ws === 'songs') render(); }
    };
    if (names.indexOf(name) >= 0 && name !== S().project.name) confirmBox(`"${name}" is already saved. Replace it?`, 'Its old version is kept in your library (the PC Studio: Open → ⟲).', 'Replace it', () => go(true));
    else go(name === S().project.name);
  }
  function save() {
    const p = S().project;
    if (!p.named) return openKeyboard('Name this song', '', saveAs);
    return saveAs(p.name);
  }

  // ════════════════ drawing the page ════════════════
  /** The windows on screen now: the layout, plus Songs while the Studio waits on its start screen. */
  function winsNow(s) {
    const list = layout.one ? [{ id: ws, w: 12 }] : layout.wins.slice();
    if (s && s.startOpen && !list.some(w => w.id === 'songs')) list.unshift({ id: 'songs', w: 12 });
    return list;
  }
  function mainWidth() {
    const m = $('main'); const cs = getComputedStyle(m);
    return m.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
  }
  function markCurrent() {
    document.querySelectorAll('.win').forEach(w => w.classList.toggle('cur', w.dataset.win === ws));
    document.querySelectorAll('.nav').forEach(b => b.classList.toggle('cur', !layout.one && b.dataset.ws === ws));
  }
  function render() {
    paintConn();
    const s = S();
    if (s && !sawState) { sawState = true; needCatalog().then(() => { if (document.querySelector('.songs, .dhead')) render(); }); }
    let toSongs = false;
    if (s && s.startOpen && !wasStartOpen && !overlay) { if (layout.one) ws = 'songs'; songList = null; toSongs = true; }   // the Studio is on its start screen: pick a song from here
    wasStartOpen = !!(s && s.startOpen);
    const list = winsNow(s);
    if (!layout.one && !list.some(w => w.id === ws)) ws = list[0].id;     // "current" is always a window on screen
    document.querySelectorAll('.nav').forEach(b => {
      const shown = list.some(w => w.id === b.dataset.ws);
      b.classList.toggle('on', shown);
      b.classList.toggle('cur', !layout.one && b.dataset.ws === ws);
      b.setAttribute('aria-current', b.dataset.ws === ws ? 'page' : 'false');
    });
    $('projName').textContent = s ? s.project.name : '—';
    const key = focusKey();
    paintTransport();
    const main = $('main');
    if (!s) {
      const st = TvClient.status();
      const offer = TvClient.where() === 'pc' && st === 'host-offline';
      main.classList.remove('wmode');
      main.innerHTML = `<p class="empty">${esc(CONN[st][0])}</p>` + (offer
        ? '<div class="afoot centre"><button class="f primary" data-key="wh:tv" data-act="where" data-where="tv" data-help="where">Run it on this TV instead — sound from the TV</button></div>' : '');
      if (!overlay) refocus(key);
      return;
    }
    if (!track(selTrack)) selTrack = s.selectedTrack || (s.tracks[0] && s.tracks[0].id);
    const keep = { x: main.scrollLeft, y: main.scrollTop, wins: {} };
    main.querySelectorAll('.win').forEach(w => { const b = w.querySelector('.wbody'); if (b) keep.wins[w.dataset.win] = [b.scrollLeft, b.scrollTop]; });
    const W = mainWidth();
    main.classList.toggle('wmode', !layout.one);
    if (layout.one) main.innerHTML = VIEWS[ws]({ w: W });
    else {
      const u = remPx();
      main.innerHTML = '<div class="wins">' + list.map(w => {
        const inner = W * w.w / 12 - u - 1.6 * u;                    // its share, less the gap and its own padding
        const head = arranging
          ? `<button class="f wframe" data-key="wf:${w.id}" data-act="winframe" data-win="${w.id}" data-help="winframe">${esc(WINS[w.id])} <small>${w.w} of 12 wide</small></button>`
          : `<div class="wtitle">${esc(WINS[w.id])}</div>`;
        return `<section class="win${w.id === ws ? ' cur' : ''}${arranging ? ' arranging' : ''}" data-win="${w.id}" style="grid-column: span ${w.w}">` +
               `${head}<div class="wbody"${arranging ? ' inert' : ''}>${VIEWS[w.id]({ w: inner })}</div></section>`;
      }).join('') + '</div>';
    }
    main.scrollLeft = keep.x; main.scrollTop = keep.y;
    main.querySelectorAll('.win').forEach(w => { const k = keep.wins[w.dataset.win]; const b = w.querySelector('.wbody'); if (k && b) { b.scrollLeft = k[0]; b.scrollTop = k[1]; } });
    if (document.querySelector('canvas.ticks')) drawTicks();
    if ($('prc')) drawPiano();
    drawLetterPreviews();
    if (overlay) { if (overlay.refresh && overlay.kind === 'menu') { overlay.groups = overlay.refresh(); paintOverlay(focusKey()); } return; }
    if (toSongs && !layout.one) { focus(document.querySelector('.win[data-win="songs"] .wbody .f')); return; }
    refocus(key);
    help();
  }

  // ── focus ──
  function focusKey() { const a = document.activeElement; return a && a.dataset ? a.dataset.key : null; }
  function visibleF() {
    const scope = overlay ? $('overlay') : document;
    return Array.prototype.filter.call(scope.querySelectorAll('.f'), e => !e.disabled && e.offsetParent !== null && !e.closest('[inert]'));
  }
  function focus(el) {
    if (!el) return;
    el.focus({ preventScroll: true });
    if (el.scrollIntoView) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    help();
    if (el.classList.contains('prgrid')) drawPiano();
  }
  function refocus(key) {
    const el = key && document.querySelector(`[data-key="${CSS.escape(key)}"]`);
    if (el) { el.focus({ preventScroll: true }); if (el.classList.contains('prgrid')) drawPiano(); return; }
    if (!document.activeElement || document.activeElement === document.body || !document.activeElement.isConnected) {
      focus(document.querySelector('#main .f') || document.querySelector('.nav.on'));
    }
  }
  function move(dir) {
    const cur = document.activeElement && document.activeElement.classList.contains('f') ? document.activeElement : null;
    const pool = visibleF();
    if (!cur || pool.indexOf(cur) < 0) { focus(overlay ? pool[0] : (document.querySelector('#main .f') || document.querySelector('.nav'))); return; }
    const r = cur.getBoundingClientRect();
    let best = null, bestScore = Infinity;
    pool.forEach(el => {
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
    cell: '✕ Bar on / off · L2/R2 Letter · △ Bar & section menu · □ Mute · L1/R1 Track · Options Play',
    cellaudio: '✕ Recording on / off here · △ More · □ Mute · L1/R1 Track',
    step: '✕ Hit on / off · L2/R2 Soft · Hit · Accent · Rolls · △ Hit types · □ Mute · L1/R1 Lane',
    letter: '✕ Play + edit this letter · △ Edit only, clear, copy · □ Mute · L1/R1 Track',
    track: '✕ Track menu: sound, length, move, delete · △ same · □ Mute · L1/R1 Track',
    sec: '✕ Section menu: loop, length, duplicate, add, move, delete · △ same',
    fader: 'L2 / R2 Volume down / up · □ Mute · △ Track menu',
    pan: 'L2 / R2 Pan left / right · ✕ Centre',
    bpm: 'L2 / R2 Tempo down / up (hold to run) · Options Play / Stop',
    swing: 'L2 / R2 Swing less / more',
    kit: '✕ Pick the drum kit',
    bars: '✕ / L2 / R2 Pattern length 1, 2 or 4 bars',
    prlen: 'L2 / R2 or ✕ Length of new notes',
    prtrack: '✕ Edit this instrument · L1/R1 Previous / next instrument',
    prgrid: 'Arrows Move · ✕ Add / remove note · L2/R2 Note shorter / longer · △ Menu · ○ Leave grid · L1/R1 Instrument',
    ms: '✕ Switch on / off · □ Mute · L1/R1 Track',
    song: '✕ Open it (asks first)',
    cont: '✕ Reopen what was open before (its autosave)',
    where: '✕ Run the Studio here — the sound plays where the Studio runs',
    windows: '✕ Windows: what the TV shows, ready-made and saved layouts, move & resize',
    winframe: 'Arranging windows: L1/R1 Move earlier / later · L2/R2 Narrower / wider · □ Hide it · △ Windows menu · ✕ or ○ Done',
    mode: 'Loop parts: each track loops its letter · Play song: the timeline plays',
    ov: '✕ Choose · ○ Close',
    def: '✕ Select · Share Next screen · Options Play / Stop'
  };
  function help() {
    const a = document.activeElement;
    if (arranging && !overlay) { $('help').textContent = HELP.winframe; return; }
    $('help').textContent = HELP[(a && a.dataset && a.dataset.help) || 'def'] + (overlay ? '' : '   ·   ○ Back to the screen tabs');
  }

  // ── actions ──
  function setWs(name) {
    if (layout.one) { ws = name; render(); focus(document.querySelector('#main .f')); return; }
    if (!layout.wins.some(w => w.id === name)) {
      const at = layout.wins.findIndex(w => w.id === ws);
      layout.wins.splice(at < 0 ? layout.wins.length : at + 1, 0, { id: name, w: WIN_W[name] });
      saveLayout();
      toast(`${WINS[name]} added — ▦ Windows changes the layout.`);
    }
    ws = name; render(); focusWin(name);
  }
  function focusWin(id) { focus(document.querySelector(`.win[data-win="${id}"] .wbody .f`) || document.querySelector(`.win[data-win="${id}"] .f`) || document.querySelector('#main .f')); }
  /** Make sure a window is on screen (an editor opening from a menu, say). */
  function showWin(id) {
    if (!layout.one && !layout.wins.some(w => w.id === id)) { layout.wins.push({ id: id, w: WIN_W[id] }); saveLayout(); }
    ws = id;
  }
  function saveLayout() { store.set('bhs.tv.layout', layout.one ? { one: true, ws: ws } : { one: false, wins: layout.wins }); }
  function applyLayout(l, label) {
    arranging = false;
    if (!l || l.one) { layout = { one: true, wins: [] }; if (l && WINS[l.ws]) ws = l.ws; else if (!WINS[ws]) ws = 'arrange'; }
    else { layout = cleanLayout(l); if (!layout.one && !layout.wins.some(w => w.id === ws)) ws = layout.wins[0].id; }
    saveLayout(); render();
    focusWin(ws);
    if (label) toast(label);
  }
  function applyPreset(id) {
    const p = PRESETS.find(x => x.id === id); if (!p) return;
    applyLayout(p.wins ? { wins: p.wins.map(x => ({ id: x[0], w: x[1] })) } : { one: true, ws: ws }, `Layout: ${p.label}.`);
  }
  function toggleWin(id) {
    if (layout.one) {
      if (id === ws) return toast('One window always stays — pick another layout or add a window.');
      layout = { one: false, wins: [{ id: ws, w: 12 }, { id: id, w: WIN_W[id] }] };
    } else if (layout.wins.some(w => w.id === id)) {
      if (layout.wins.length === 1) return toast('One window always stays.');
      layout.wins = layout.wins.filter(w => w.id !== id);
      if (ws === id) ws = layout.wins[0].id;
    } else layout.wins.push({ id: id, w: WIN_W[id] });
    saveLayout(); render();
  }
  function windowsMenu() {
    const build = () => {
      const shown = (id) => (layout.one ? ws === id : layout.wins.some(w => w.id === id));
      const mine = savedLayouts.map((L, i) => ({ label: L.name, key: 's' + i, sub: L.one ? 'one at a time' : L.wins.map(w => WINS[w.id]).join(' · '), run: () => applyLayout(L, `Layout: ${L.name}.`) }));
      mine.push({ label: 'Save this layout…', key: 'save', run: () => openKeyboard('Name this layout', '', saveLayoutAs) });
      if (savedLayouts.length) mine.push({ label: 'Delete a saved layout…', key: 'del', run: deleteLayoutMenu });
      return [
        { label: 'Show on the TV', items: Object.keys(WINS).map(id => ({ label: WINS[id], key: 'w' + id, sub: shown(id) ? 'showing' : 'hidden', on: shown(id), keep: true, run: () => toggleWin(id) })) },
        { label: 'Ready-made layouts', items: PRESETS.map(p => ({ label: p.label, key: 'p' + p.id, sub: p.sub, run: () => applyPreset(p.id) })) },
        { label: 'Your layouts', items: mine },
        { label: 'Arrange', items: [{ label: 'Move & resize windows', key: 'arr', sub: 'L1/R1 move · L2/R2 width · □ hide', run: startArranging }] }
      ];
    };
    openMenu('Windows — what the TV shows', build(), { wide: true });
    overlay.refresh = build;
  }
  function saveLayoutAs(name) {
    const entry = layout.one ? { name: name, one: true, ws: ws, wins: [] } : { name: name, one: false, wins: layout.wins.map(w => ({ id: w.id, w: w.w })) };
    savedLayouts = [entry].concat(savedLayouts.filter(x => x.name !== name)).slice(0, 12);
    store.set('bhs.tv.layouts', savedLayouts);
    toast(`Saved the layout "${name}" on this TV.`);
  }
  function deleteLayoutMenu() {
    openMenu('Delete a saved layout', [{ items: savedLayouts.map((L, i) => ({ label: L.name, key: 'd' + i, danger: true, run: () => {
      savedLayouts = savedLayouts.filter(x => x !== L); store.set('bhs.tv.layouts', savedLayouts); toast(`Deleted "${L.name}".`);
    } })) }]);
  }
  // Move & resize: every window turns into a frame you move between with the arrows.
  function startArranging() {
    if (layout.one) layout = { one: false, wins: [{ id: ws, w: 12 }] };
    arranging = true; render();
    focus(document.querySelector(`[data-key="wf:${ws}"]`) || document.querySelector('.wframe'));
    toast('L1/R1 move a window · L2/R2 width · □ hide · ✕ or ○ done');
  }
  function finishArranging() {
    arranging = false; saveLayout(); render(); focusWin(ws);
    toast('Layout kept on this TV.');
  }
  function frameId() { const a = document.activeElement; return a && a.dataset && a.dataset.act === 'winframe' ? a.dataset.win : null; }
  function moveWin(dir) {
    const id = frameId(); const i = layout.wins.findIndex(w => w.id === id); if (i < 0) return;
    const j = i + dir; if (j < 0 || j >= layout.wins.length) return;
    const w = layout.wins.splice(i, 1)[0]; layout.wins.splice(j, 0, w);
    saveLayout(); render();
  }
  function sizeWin(sign) {
    const id = frameId(); const w = layout.wins.find(x => x.id === id); if (!w) return;
    const n = Math.max(4, Math.min(12, w.w + sign)); if (n === w.w) return;
    w.w = n; saveLayout(); render();
  }
  function hideWin() {
    const id = frameId(); if (!id) return;
    if (layout.wins.length === 1) return toast('One window always stays.');
    const i = layout.wins.findIndex(w => w.id === id);
    layout.wins.splice(i, 1);
    if (ws === id) ws = layout.wins[Math.min(i, layout.wins.length - 1)].id;
    saveLayout(); render();
    focus(document.querySelector(`[data-key="wf:${ws}"]`) || document.querySelector('.wframe'));
    toast(`${WINS[id]} hidden — ▦ Windows brings it back.`);
  }
  // Where the Studio runs (and so where the sound comes out).
  function switchWhere(w) {
    if (w === TvClient.where()) return toast(w === 'tv' ? 'The Studio already runs on this TV.' : 'Already using the Studio on the PC.');
    const go = () => { store.set('bhs.tv.where', w); songList = null; if (layout.one) ws = 'songs'; TvClient.setWhere(w); render(); };
    if (w === 'pc') {
      return confirmBox('Use the Studio on the PC instead?', 'The Studio on this TV closes, and so does its song — save it first to keep it. The sound then comes from the PC: open BHS Studio there and press TV.', 'Switch to the PC', go);
    }
    confirmBox('Run the Studio on this TV?', 'This TV starts its own Studio, so the sound comes out of the TV (and the speakers on it). The PC can stay off. Your saved songs are here too.', 'Run it here', go);
  }
  /** ✕ on a letter plays it and edits it. Letters only play in Loop parts, so switch to that first. */
  async function pickLetter(trackId, v) {
    const s = S();
    if (s && s.transport.mode === 'song') {
      const r = await cmd('transport.setMode', { mode: 'pattern' });
      if (r && r.ok) toast('Loop parts is on now, so you hear the letters you pick. Play song (top bar) goes back to the timeline.');
    }
    return cmd('pattern.select', { track: trackId, v: v });
  }
  async function activate(el) {
    if (!el) return;
    const d = el.dataset;
    if (d.ws) return setWs(d.ws);
    if (d.track) selTrack = d.track;
    const s = S();
    switch (d.act) {
      case 'windows': return windowsMenu();
      case 'where': return switchWhere(d.where);
      case 'winframe': return finishArranging();
      case 'ov': return runItem(+d.i);
      case 'osk': return oskKey(d.ch);
      case 'play': return cmd('transport.toggle');
      case 'mode': return cmd('transport.setMode', { mode: d.mode });
      case 'click': return cmd('transport.setClick', { on: !s.transport.metronome });
      case 'unloop': return cmd('transport.loopSection', { section: null });
      case 'undo': return cmd('project.undo');
      case 'redo': return cmd('project.redo');
      case 'save': return save();
      case 'saveas': return openKeyboard('Save as a new name', s.project.named ? s.project.name + ' 2' : '', saveAs);
      case 'continue': return confirmBox('Pick up the last session?', `The Studio on ${HERE()} goes back to what it had open before (its autosave). The song open now is replaced.`, 'Pick it up', async () => {
        const r = await cmd('project.continue', {}, { timeout: 30000 }); if (r.ok) { toast('Picked up the last session.'); toArrange(); }
      });
      case 'refresh': songList = null; return render();
      case 'tpl': return openTemplate(d.id);
      case 'open': return songList && openSong(songList.names[+d.i]);
      case 'bpm': return toast('Use L2 / R2 to change the tempo.');
      case 'swing': return toast('Use L2 / R2 to change the swing.');
      case 'vol': case 'master': return toast('Use L2 / R2 to move the fader.');
      case 'pan': return cmd('mixer.setPan', { track: d.track, value: 0 });
      case 'mute': return cmd('mixer.setMute', { track: d.track, on: !(chan(d.track) || {}).muted });
      case 'solo': return cmd('mixer.setSolo', { track: d.track, on: !(chan(d.track) || {}).soloed });
      case 'clearsolo': return cmd('mixer.clearSolo');
      case 'letter': return pickLetter(d.track, +d.v);
      case 'trackmenu': { const t = track(d.track); if (t) trackMenu(t); return; }
      case 'secmenu': return sectionMenu(d.sec);
      case 'cell': {
        const tid = d.track, bar = +d.bar;
        return edit('arrange.setCells', () => {
          const t = track(tid); if (!t) return null;
          const cells = songCells(t);
          const v = cells[bar] ? cells[bar].v : OFF;
          let next = OFF;
          if (v < 0) {
            if (t.kind === 'audio') next = 0;
            else {
              for (let b = bar - 1; b >= 0 && next < 0; b--) if (cells[b].v >= 0) next = cells[b].v;
              for (let b = bar + 1; b < cells.length && next < 0; b++) if (cells[b].v >= 0) next = cells[b].v;
              if (next < 0) next = t.edit || 0;
            }
          }
          return { edits: [{ track: t.id, bar: bar, v: next }] };
        });
      }
      case 'step': return edit('drums.toggleStep', { track: d.track, v: +d.v, i: +d.i });
      case 'zoom': zoom = Math.max(0.4, Math.min(3, zoom * (+d.d > 0 ? 1.35 : 1 / 1.35))); return render();
      case 'addtrack': return addTrackPicker(d.kind);
      case 'addsec': return cmd('section.add', {}).then(r => { if (r.ok) toast('Added a section at the end.'); });
      case 'kit': return kitPicker();
      case 'sound': return soundPicker(d.track);
      case 'bars': { const t = track(d.track); if (!t) return; const order = [1, 2, 4]; return cmd('track.setBars', { track: t.id, bars: order[(order.indexOf(t.bars) + 1) % 3] }); }
      case 'prlen': return setLen(1);
      case 'prtrack': prUse(d.track); render(); return focus(document.querySelector('.prgrid'));
      case 'prgrid': return prToggle();
    }
  }
  function context(el) {
    if (!el || !el.dataset) return;
    const d = el.dataset; const t = d.track ? track(d.track) : null;
    switch (d.act) {
      case 'cell': return t && cellMenu(t, +d.bar, +d.v);
      case 'step': return stepMenu(d);
      case 'letter': return t && letterMenu(t, +d.v);
      case 'secmenu': return sectionMenu(d.sec);
      case 'prgrid': return t && pianoMenu(t);
      case 'kit': return kitPicker();
      case 'song': case 'open': case 'tpl': return activate(el);
    }
    if (t) return trackMenu(t);
    toast('Nothing more to do here — △ opens a menu on tracks, bars, sections, steps, letters and the piano roll.');
  }
  function adjust(sign) {
    const a = document.activeElement; const s = S(); if (!a || !a.dataset || !s) return;
    const d = a.dataset;
    switch (d.act) {
      case 'bpm': return cmd('transport.setBpm', { bpm: Math.max(40, Math.min(220, s.transport.bpm + sign)) });
      case 'swing': return cmd('project.setSwing', { value: Math.round(Math.max(0, Math.min(0.6, (s.swing || 0) + sign * 0.05)) * 100) / 100 });
      case 'vol': { const c = chan(d.track); if (!c) return; return cmd('mixer.setVolume', { track: c.id, value: Math.round(Math.max(0, Math.min(1.5, c.volume + sign * 0.05)) * 100) / 100 }); }
      case 'master': return cmd('mixer.setMaster', { value: Math.round(Math.max(0, Math.min(1.5, s.mixer.master + sign * 0.05)) * 100) / 100 });
      case 'pan': { const c = chan(d.track); if (!c) return; return cmd('mixer.setPan', { track: c.id, value: Math.round(Math.max(-1, Math.min(1, (c.pan || 0) + sign * 0.1)) * 10) / 10 }); }
      case 'cell': {
        const tid = d.track, bar = +d.bar;
        return edit('arrange.setCells', () => {
          const t = track(tid); if (!t) return null;
          const order = t.kind === 'audio' ? [OFF, 0] : [OFF, 0, 1, 2, 3];
          const cur = songCells(t)[bar]; const i = order.indexOf(cur ? cur.v : OFF);
          return { edits: [{ track: t.id, bar: bar, v: order[(i + sign + order.length) % order.length] }] };
        });
      }
      case 'step': {
        // off → soft → hit → accent → roll ×2 → ×3 → ×4 (and back down); stops at the ends
        const tid = d.track, v = +d.v, at = +d.i;
        return edit('drums.setStep', () => {
          const t = track(tid); if (!t) return null;
          const cur = (t.patterns[v] || [])[at] || 0;
          let i = HIT_CYCLE.indexOf(cur);
          if (i < 0) i = HIT_CYCLE.indexOf(cur % 10 === 1 ? 1 : cur % 10 === 3 ? 3 : 2);   // an uncommon roll: start from its level
          const j = Math.max(0, Math.min(HIT_CYCLE.length - 1, i + sign));
          if (j === i) return null;
          return { track: tid, v: v, i: at, code: HIT_CYCLE[j] };
        });
      }
      case 'bars': { const t = track(d.track); if (!t) return; const order = [1, 2, 4]; const i = Math.max(0, Math.min(2, order.indexOf(t.bars) + sign)); return cmd('track.setBars', { track: t.id, bars: order[i] }); }
      case 'prlen': return setLen(sign);
      case 'prgrid': return prResize(sign);
    }
    toast('L2 / R2 change tempo, swing, faders, pan, a bar\'s letter, a hit\'s type or a note\'s length.');
  }
  function stepTrack(dir) {
    const s = S(); if (!s) return;
    if (ws === 'piano') {
      const list = synths(); if (!list.length) return;
      const i = list.findIndex(t => t.id === pr.track);
      prUse(list[Math.max(0, Math.min(list.length - 1, i + dir))].id);
      const inGrid = document.activeElement && document.activeElement.classList.contains('prgrid');
      render();
      if (inGrid) focus(document.querySelector('.prgrid'));
      return toast(track(pr.track).name);
    }
    const a = document.activeElement;
    const scope = (a && a.closest && a.closest('.win')) || $('main');       // the window you're in
    const rows = Array.prototype.map.call(scope.querySelectorAll('[data-track]'), e => e.dataset.track).filter((x, i, l) => l.indexOf(x) === i);
    if (!rows.length) return;
    const cur = a && a.dataset && a.dataset.track ? a.dataset.track : selTrack;
    const i = Math.max(0, Math.min(rows.length - 1, rows.indexOf(cur) + dir));
    selTrack = rows[i];
    // Same column on the new row if it has one (the same drum step or bar), else its first control.
    let target = null;
    if (a && a.dataset && a.dataset.key) {
      const parts = a.dataset.key.split(':'); const at = parts.indexOf(cur);
      if (at >= 0) { parts[at] = selTrack; target = document.querySelector(`[data-key="${CSS.escape(parts.join(':'))}"]`); }
    }
    focus(target || scope.querySelector(`[data-track="${CSS.escape(selTrack)}"]`));
  }

  TvInput.on((action) => {
    if (action === 'pad-connected') return toast('Controller connected.');
    if (action === 'pad-disconnected') return toast('Controller disconnected — the TV remote still works.', true);
    const a = document.activeElement;
    const isF = a && a.classList && a.classList.contains('f');
    if (overlay) {
      switch (action) {
        case 'up': case 'down': case 'left': case 'right': return move(action);
        case 'select': return activate(isF ? a : null);
        case 'back': return closeOverlay();
        case 'l2': if (overlay.kind === 'osk') return oskKey('bs'); return;
        case 'r2': if (overlay.kind === 'osk') return oskKey(' '); return;
        case 'options': case 'playpause': return cmd('transport.toggle');
      }
      return;
    }
    if (arranging) {
      switch (action) {
        case 'up': case 'down': case 'left': case 'right': return move(action);
        case 'l1': return moveWin(-1);
        case 'r1': return moveWin(1);
        case 'l2': return sizeWin(-1);
        case 'r2': return sizeWin(1);
        case 'square': return hideWin();
        case 'triangle': return windowsMenu();
        case 'select': case 'back': return finishArranging();
        case 'options': case 'playpause': return cmd('transport.toggle');
      }
      return;
    }
    if (isF && a.dataset.act === 'prgrid' && (action === 'up' || action === 'down' || action === 'left' || action === 'right')) {
      if (prMove(action)) return;
    }
    switch (action) {
      case 'up': case 'down': case 'left': case 'right': return move(action);
      case 'select': return activate(isF ? a : null);
      case 'back': return focus(document.querySelector('.nav.cur') || document.querySelector('.nav.on'));
      case 'options': case 'playpause': return cmd('transport.toggle');
      case 'share': {
        if (layout.one) return setWs(SCREENS[(SCREENS.indexOf(ws) + 1) % SCREENS.length]);
        const list = winsNow(S()); const i = list.findIndex(w => w.id === ws);
        ws = list[(i + 1) % list.length].id; markCurrent(); return focusWin(ws);
      }
      case 'square': if (isF && a.dataset.track) return cmd('mixer.setMute', { track: a.dataset.track, on: !(chan(a.dataset.track) || {}).muted }); return;
      case 'triangle': return context(isF ? a : null);
      case 'l1': return stepTrack(-1);
      case 'r1': return stepTrack(1);
      case 'l2': return adjust(-1);
      case 'r2': return adjust(1);
    }
  });
  // Mouse / touch still work (handy when testing on a PC).
  // A click made by Enter/Space (detail 0) is ignored: TvInput already turned that key into "select".
  document.addEventListener('click', (e) => {
    const el = e.target.closest('.f'); if (!el) return;
    e.preventDefault();
    if (e.detail === 0) return;
    if (el.classList.contains('prgrid')) {
      const cv = $('prc'); const t = prTrack(); if (!cv || !t) return;
      const rc = cv.getBoundingClientRect(); const gut = prGut(), steps = t.bars * S().stepsPerBar;
      if (e.clientX - rc.left < gut) return;
      pr.s = Math.max(0, Math.min(steps - 1, Math.floor((e.clientX - rc.left - gut) / ((rc.width - gut) / steps))));
      pr.m = pr.lo + Math.floor((rc.bottom - e.clientY) / (rc.height / 24));
      el.focus({ preventScroll: true });
    }
    activate(el);
  });
  document.addEventListener('contextmenu', (e) => { const el = e.target.closest('.f'); if (el && !overlay) { e.preventDefault(); el.focus({ preventScroll: true }); context(el); } });
  document.addEventListener('focusin', (e) => {
    help();
    if (!layout.one) {                       // the window you're in is "the current screen" for L1/R1, Share, ○
      const w = e.target && e.target.closest && e.target.closest('.win');
      if (w && w.dataset.win !== ws) { ws = w.dataset.win; markCurrent(); }
    }
  });
  document.addEventListener('focusout', (e) => { if (e.target && e.target.classList && e.target.classList.contains('prgrid')) setTimeout(drawPiano, 0); });

  TvClient.on((kind) => { if (kind === 'transport') paintTransport(); else render(); });
  window.addEventListener('resize', render);

  // ── where the Studio runs: this TV (inside the TV app, unless changed) or the PC ──
  const savedWhere = store.get('bhs.tv.where', null);
  if (layout.one) { const w = store.get('bhs.tv.layout', null); if (w && WINS[w.ws]) ws = w.ws; }
  TvClient.setWhere(savedWhere === 'tv' || savedWhere === 'pc' ? savedWhere : (TvInput.inApp ? 'tv' : 'pc'));

  // ── is the TV fast enough? The badge lights only for a step late enough to hear (30 ms or more, Brian
  // 30 Nov 2026: tiny blips nobody hears were lighting it) or a real dropout. Every late step still goes
  // to the server log (/api/tv/report) so it can be checked without anyone at the TV. ──
  const longTasks = { n: 0, max: 0 };
  try { new PerformanceObserver((l) => l.getEntries().forEach(e => { longTasks.n++; longTasks.max = Math.max(longTasks.max, e.duration); })).observe({ type: 'longtask', buffered: false }); } catch (_) { /* not supported */ }
  let lastHealth = null, troubleUntil = 0, wasPlaying = false, playedSince = 0, lastReport = 0, readySent = false;
  function report(reason, h) {
    const s = S();
    const body = Object.assign({}, h || {}, {
      where: TvClient.where(), reason: reason, inApp: !!TvInput.inApp, playing: !!(s && s.transport.playing),
      tracks: s ? s.tracks.length : 0, bpm: s ? s.transport.bpm : 0, longTasks: longTasks.n, longestTaskMs: Math.round(longTasks.max),
      seconds: playedSince ? Math.round((Date.now() - playedSince) / 1000) : 0,
      viewW: window.innerWidth, viewH: window.innerHeight, dpr: window.devicePixelRatio || 1,
      layout: layout.one ? 'one:' + ws : layout.wins.map(w => w.id + w.w).join(','), ua: navigator.userAgent
    });
    longTasks.n = 0; longTasks.max = 0;
    fetch('/api/tv/report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {});
  }
  setInterval(() => {
    if (TvClient.where() !== 'tv' || TvClient.status() !== 'connected') return;
    const h = TvClient.health(); if (!h) return;
    if (!readySent) { readySent = true; report('ready', h); }
    if (lastHealth && ((h.heard || 0) > (lastHealth.heard || 0) || (h.glitches || 0) > (lastHealth.glitches || 0))) troubleUntil = Date.now() + 15000;
    lastHealth = h;
    const trouble = Date.now() < troubleUntil;
    if (trouble !== soundTrouble) { soundTrouble = trouble; paintConn(); }
    const s = S(); const playing = !!(s && s.transport.playing); const now = Date.now();
    if (playing && !wasPlaying) { playedSince = now; lastReport = now; }
    if (!playing && wasPlaying) report('stopped', h);
    else if (playing && now - lastReport > 30000) { lastReport = now; report('playing', h); }
    wasPlaying = playing;
  }, 2500);
  render();
  focus(document.querySelector('.nav.on') || document.querySelector('.nav'));
})();
