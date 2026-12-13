// tv-app.js — BHS StudioView: the whole Studio from the sofa with a DualShock 4
// or the TV remote. Screens: Songs, Arrange, Patterns, Drum machine, Piano roll,
// Mixer, plus the transport strip and pop-up menus / sound pickers / an
// on-screen keyboard. Everything is drawn from the host's snapshot
// (TvClient.state()); every change is a command the Studio on the PC carries
// out, so the TV never keeps its own copy of the song.
//
// Buttons everywhere: ✕ do it · ○ back · □ mute · △ menu for the thing in focus ·
// LT/RT tap jump · hold LT drag · hold RT record · L1/R1 copy/paste · L3/R3 mute/solo · Options play/stop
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
  const prGut = (t) => Math.round((t && t.rows ? 7 : 3.2) * remPx());   // a drum kit's rows carry names
  /** A row's name: the drum on a drum-kit instrument, else the note. */
  const rowName = (t, m) => (t && t.rows && t.rows.names[m - t.rows.lo]) || noteName(m);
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
      const fr = sec.from && sec.from[t.id];
      for (let b = 0; b < sec.bars; b++) {
        const p = fr && fr[b] != null ? fr[b] : null;              // a block that remembers its part (moved / copied / trimmed)
        out.push({ v: c[b] == null ? OFF : c[b], sec: sec, barIn: b, p: p, ph: p == null ? b : p });
      }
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
    const sig = JSON.stringify([tr.playing, tr.mode, tr.bpm, tr.metronome, tr.loopSection, !!tr.recording, s.sections.map(x => x.id + ':' + x.name).join('|')]);
    const pos = el.querySelector('.tpos');
    if (sig === transportSig && pos) {
      const text = posLabel();
      if (pos.textContent !== text) pos.textContent = text;
      paintPlayhead();
      return;
    }
    transportSig = sig;
    const loop = tr.loopSection ? (s.sections.find(x => x.id === tr.loopSection) || {}).name : null;
    const html =
      `<button class="f tplay${tr.playing ? ' on' : ''}" data-key="t:play" data-act="play">${tr.playing ? '■ Stop' : '▶ Play'}</button>` +
      `<span class="tpos" aria-label="Position">${esc(posLabel())}</span>` +
      `<span class="tmode"><button class="f${tr.mode === 'pattern' ? ' on' : ''}" data-key="t:mp" data-act="mode" data-mode="pattern" data-help="mode">Loop parts</button>` +
      `<button class="f${tr.mode === 'song' ? ' on' : ''}" data-key="t:ms" data-act="mode" data-mode="song" data-help="mode">Play song</button></span>` +
      `<button class="f trec${tr.recording ? ' on' : ''}" data-key="t:rec" data-act="recsong" data-help="recsong">${tr.recording ? '■ Stop recording' : '● Rec song'}</button>` +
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
  function paintPlayhead() { paintNow(true); }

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
        const start = c.v >= 0 && (b === 0 || !joins(cells, b) || c.barIn === 0);
        const part = start && c.p != null && t.bars ? '·' + ((((c.p % t.bars) + t.bars) % t.bars) + 1) : '';
        btns += `<button class="f cell${c.v >= 0 ? ' on' : ''}${start ? ' start' : ''}" style="left:${b * px}px;width:${px}px" data-key="ar:c:${t.id}:${b}" data-act="cell" data-track="${t.id}" data-bar="${b}" data-v="${c.v}" data-help="${t.kind === 'audio' ? 'cellaudio' : 'cell'}" aria-label="${esc(t.name)} bar ${b + 1}: ${c.v >= 0 ? (t.kind === 'audio' ? 'on' : LET[c.v]) : 'off'}">${start && t.kind !== 'audio' ? LET[c.v] + part : (start && part ? '♪' + part : '')}</button>`;
      });
      return `<div class="arow${t.id === selTrack ? ' sel' : ''}"><div class="aname">${nameButton(t, 'ar')}${msButtons(t, 'ar')}</div>` +
             `<div class="alane" style="width:${bars * px}px"><canvas class="ticks" data-track="${t.id}" data-px="${px}" style="width:${bars * px}px" width="${bars * px}" height="10"></canvas>${btns}</div></div>`;
    }).join('');
    return `<div class="arr"><div class="ahead"><div class="aname"><button class="f" data-key="ar:zo" data-act="zoom" data-d="-1">Zoom −</button><button class="f" data-key="ar:zi" data-act="zoom" data-d="1">Zoom +</button></div>` +
           `<div class="alane" style="width:${bars * px}px"><div class="secs">${secRow}</div><div class="nums">${nums}</div></div></div>${rows}` +
           `<div id="playhead" class="playhead" data-px="${px}" data-x0="0" hidden></div></div>` +
           `<div class="afoot"><button class="f primary" data-key="ar:addtrack" data-act="addtrack">+ Add instrument</button>` +
           `<button class="f" data-key="ar:addsec" data-act="addsec">+ Add section</button>` +
           `<span class="note">${esc(helpText('✕ on a bar turns it on/off · {hold-l2} to drag it (↕ letter) · {square} insert 4 bars · {l1} copy · {r1} paste · {triangle} more', 'arrange'))}</span></div>`;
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
      const vols = (t.vols && t.vols[v]) || [];
      const cells = steps.map((code, i) =>
        `<button class="f step lv${code ? (code % 10 || 2) : 0}${code && vols[i] != null ? ' own' : ''}${code >= 20 ? ' roll' : ''}${i % 4 === 0 ? ' beat' : ''}${i % spb === 0 && i ? ' bar' : ''}"${code && vols[i] != null ? ` style="--vol:${Math.round(Math.min(1, vols[i] / 1.3) * 100)}%"` : ''} data-key="dr:${t.id}:${i}" data-act="step" data-track="${t.id}" data-v="${v}" data-i="${i}" data-code="${code}" data-help="step" aria-pressed="${code > 0}" aria-label="${esc(t.name)} step ${i + 1}: ${HIT_NAME[code] || 'Hit'}">${stepGlyph(code)}</button>`).join('');
      return `<div class="drow${t.id === selTrack ? ' sel' : ''}${t.lockLane ? ' locked' : ''}" data-track="${t.id}"><div class="dname">${nameButton(t, 'dr')}</div><div class="dls">${lets}</div><div class="dms">${msButtons(t, 'dr')}<button class="f dice" data-key="dr:dice:${t.id}" data-act="dice" data-track="${t.id}" data-v="${v}" data-help="dice" aria-label="Random pattern for ${esc(t.name)}">🎲</button><button class="f dvol" data-key="dr:vol:${t.id}" data-act="vol" data-track="${t.id}" data-help="fader" aria-label="${esc(t.name)} volume">${Math.round(((chan(t.id) || {}).volume || 0) * 100)}%</button></div><div class="steps" style="--n:${Math.min(steps.length, 32)}">${cells}</div></div>`;
    }).join('') + '</div><p class="note">' + esc(helpText('✕ hit on/off · {hold-l2} + ↕ soft → hit → accent → rolls · {l2}/{r2} jump a beat · {triangle} hit types · letters pick which pattern you edit (and hear).', 'drums')) + '</p>';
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
    pr.m = all.length ? all[Math.floor(all.length / 2)] : t.rows ? t.rows.lo : 60;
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
        <button class="f" data-key="pr:vol" data-act="vol" data-track="${t.id}" data-help="fader">Volume ${Math.round(((chan(t.id) || {}).volume || 0) * 100)}%</button>
        <button class="f dice" data-key="pr:dice" data-act="dice" data-track="${t.id}" data-v="${v}" data-help="dice">🎲 Random</button>
        ${msButtons(t, 'pr')}</div>
      <div class="f prgrid" tabindex="0" data-key="pr:grid" data-act="prgrid" data-track="${t.id}" data-help="prgrid" role="grid" aria-label="Piano roll"><canvas id="prc"></canvas><div id="prPlay" class="prplay" hidden></div></div>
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
    const gr0 = grab && (grab.kind === 'note' || grab.kind === 'notes') && grab.track === t.id ? grab : null;
    // The grid is only as tall as the music: the notes' range and the cursor, plus two rows of room each way
    // (at least 12 rows, at most 24, then it scrolls). It used to be 24 rows always, so empty keys ran to the
    // top and bottom of the screen with nothing played near them (Brian, 1 Dec 2026). Moving past the edge grows it.
    let rows;
    if (t.rows) {                                     // a drum kit: exactly its drums, kick at the bottom
      rows = t.rows.names.length; pr.lo = t.rows.lo;
      pr.m = Math.max(pr.lo, Math.min(pr.lo + rows - 1, pr.m));
    } else {
      const ms = (t.patterns[t.edit] || []).map(n => n.m).concat(gr0 ? gr0.ghost().map(n => n.m) : []);
      const lo = Math.min(pr.m, ...ms), hi = Math.max(pr.m, ...ms);
      rows = Math.max(12, Math.min(24, hi - lo + 1 + 4));
      if (hi - lo + 1 + 4 <= 24) pr.lo = lo - Math.floor((rows - (hi - lo + 1)) / 2);
      else { if (pr.m < pr.lo) pr.lo = pr.m; if (pr.m > pr.lo + rows - 1) pr.lo = pr.m - rows + 1; }
      pr.lo = Math.max(12, Math.min(108 - rows + 1, pr.lo));
    }
    pr.rows = rows;
    box.style.height = '';
    const full = box.clientHeight;
    box.style.height = Math.round(full * rows / 24) + 'px';
    const W = box.clientWidth, H = box.clientHeight;
    const dpr = DPR();
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const gut = prGut(t), steps = t.bars * S().stepsPerBar;
    pr.s = Math.max(0, Math.min(steps - 1, pr.s));
    const rh = H / rows, cw = (W - gut) / steps;
    const yOf = (m) => H - (m - pr.lo + 1) * rh;
    for (let r = 0; r < rows; r++) {
      const m = pr.lo + r, y = yOf(m);
      const dark = t.rows ? r % 2 === 1 : BLACK.indexOf(m % 12) >= 0;
      g.fillStyle = dark ? 'rgba(0,0,0,0.35)' : 'rgba(233,225,204,0.05)';
      g.fillRect(gut, y, W - gut, rh - 1);
      g.fillStyle = t.rows || m % 12 === 0 ? '#e9e1cc' : 'rgba(233,225,204,0.45)';
      g.font = Math.round(Math.min(0.9 * remPx(), rh * 0.75)) + 'px monospace';
      if (t.rows || m % 12 === 0 || m === pr.m) g.fillText(rowName(t, m), 4, y + rh * 0.78);
    }
    for (let k = 0; k <= steps; k++) {
      g.fillStyle = k % 16 === 0 ? 'rgba(233,225,204,0.55)' : k % 4 === 0 ? 'rgba(233,225,204,0.22)' : 'rgba(233,225,204,0.07)';
      g.fillRect(gut + k * cw, 0, k % 16 === 0 ? 2 : 1, H);
    }
    const focused = document.activeElement === box;
    // The cursor is one cell, with its note name lit in the left column. It used to light a whole row and a
    // whole column too, which ran to the edges of the grid where nothing was played (Brian, 1 Dec 2026).
    if (focused) { g.fillStyle = 'rgba(217,154,58,0.35)'; g.fillRect(0, yOf(pr.m), gut - 2, rh); }
    const gr = grab && (grab.kind === 'note' || grab.kind === 'notes') && grab.track === t.id && grab.v === t.edit ? grab : null;
    const drawNote = (n) => {
      g.fillRect(gut + n.s * cw + 1, yOf(n.m) + 1, Math.max(3, n.l * cw - 2), rh - 3);
    };
    (t.patterns[t.edit] || []).forEach((n, k) => {
      if (n.m < pr.lo || n.m >= pr.lo + rows) return;
      // being dragged: faint where it was; otherwise as bright as it is loud
      g.globalAlpha = (gr && (gr.kind === 'notes' || (n.s === gr.n0.s && n.m === gr.n0.m)) ? 0.3 : 1) * (0.35 + 0.65 * (n.vel == null ? 1 : n.vel));
      g.fillStyle = letterColor(t.edit); drawNote(n);
      g.fillStyle = 'rgba(20,21,18,0.6)';
      g.fillRect(gut + n.s * cw + 1, yOf(n.m) + 1, 3, rh - 3);
      if (n.sl) {                                     // an 808 slide: a white ramp into the note
        const x0 = gut + n.s * cw + 1, y0 = yOf(n.m) + 1;
        g.globalAlpha = 1; g.fillStyle = '#ffffff';
        g.beginPath(); g.moveTo(x0, y0 + rh - 3); g.lineTo(x0 + Math.min(cw, rh) * 0.9, y0); g.lineTo(x0 + Math.min(cw, rh) * 0.9, y0 + rh - 3); g.closePath(); g.fill();
      }
    });
    g.globalAlpha = 1;
    if (gr) gr.ghost().forEach(n => {
      if (n.m < pr.lo || n.m >= pr.lo + rows) return;
      g.fillStyle = letterColor(t.edit); drawNote(n);
      g.strokeStyle = '#ffffff'; g.lineWidth = 2;
      g.strokeRect(gut + n.s * cw + 1, yOf(n.m) + 1, Math.max(3, n.l * cw - 2), rh - 3);
    });
    if (focused) {
      g.strokeStyle = '#ffffff'; g.lineWidth = 3;
      g.strokeRect(gut + pr.s * cw + 1.5, yOf(pr.m) + 1.5, Math.max(4, cw - 3), rh - 3);
    }
    const i = noteAt(t, pr.s, pr.m);
    const bar = Math.floor(pr.s / 16) + 1, beat = Math.floor((pr.s % 16) / 4) + 1, six = pr.s % 4 + 1;
    const nn = i >= 0 ? t.patterns[t.edit][i] : null;
    $('prinfo').textContent = `${rowName(t, pr.m)}${nn ? ` · ${Math.round((nn.vel == null ? 1 : nn.vel) * 100)}% loud${nn.sl ? ' · slides in' : ''}` : ''} · bar ${bar} beat ${beat}.${six} · ` +
      (i >= 0 ? `note here, ${lenName(t.patterns[t.edit][i].l)} long — ✕ removes it` + helpText(' · {shorter}/{longer} shorter / longer · {hold-l2} to move it') : `empty — ✕ adds a ${lenName(pr.len)} note` + helpText(' · {shorter}/{longer} new notes shorter / longer')) +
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
      const notes = (t.patterns[t.edit] || []).map(n => ({ s: n.s, m: n.m, l: n.l, vel: n.vel, sl: n.sl, pan: n.pan }));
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
      const notes = tt.patterns[tt.edit].map(n => ({ s: n.s, m: n.m, l: n.l, vel: n.vel, sl: n.sl, pan: n.pan }));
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
  function transpose(t, by, v) {
    if (v === undefined && t) v = t.edit;
    if (!t || t.kind !== 'synth') return toast('Transpose works on an instrument with notes (not drums or recordings).');
    if (!(t.patterns[v] || []).length) return toast(`${LET[v]} has no notes yet.`);
    if (v === t.edit) pr.m = Math.max(12, Math.min(108, pr.m + by));
    return edit('notes.set', () => {
      const tt = track(t.id); if (!tt) return null;
      return { track: tt.id, v: v, notes: (tt.patterns[v] || []).map(n => ({ s: n.s, m: Math.max(0, Math.min(127, n.m + by)), l: n.l, vel: n.vel, sl: n.sl, pan: n.pan })) };
    }).then(r => r && r.ok && toast(`${t.name} ${LET[v]}: ${by > 0 ? 'up' : 'down'} ${Math.abs(by) === 12 ? 'an octave' : Math.abs(by) === 1 ? 'a semitone' : Math.abs(by) + ' semitones'}.`));
  }
  /** Transpose whatever instrument / letter you're on (a letter: that letter; anywhere else: the letter being edited). */
  function transposeHere(by) {
    const a = document.activeElement; const d = (a && a.dataset) || {};
    const t = d.act === 'prgrid' || d.act === 'prlen' ? prTrack() : d.track ? track(d.track) : null;
    if (!t) return toast('Move onto an instrument (a letter, its name, or the piano roll) to transpose it.');
    return transpose(t, by, d.act === 'letter' ? +d.v : undefined);
  }

  // ── Mixer ──
  // The shared reverb and delay (the Studio's "Reverb & delay" window): what each knob is called and how it steps.
  const FX = {
    reverbSize: { name: 'Size', fmt: v => v.toFixed(1) + 's', step: (v, d) => Math.round(Math.max(0.2, Math.min(6, v + d * 0.2)) * 10) / 10 },
    reverbDecay: { name: 'Fade', fmt: v => v.toFixed(1), step: (v, d) => Math.round(Math.max(0.3, Math.min(8, v + d * 0.2)) * 10) / 10 },
    reverbTone: { name: 'Tone', fmt: v => (v >= 1000 ? (v / 1000).toFixed(1) + 'k' : Math.round(v)) + 'Hz', step: (v, d) => Math.round(Math.max(200, Math.min(16000, v * (d > 0 ? 1.15 : 1 / 1.15))) / 50) * 50 },
    delayDivision: { name: 'Time', fmt: v => { const x = (S().mixer.divisions || []).find(q => Math.abs(q.beats - v) < 0.001); return x ? x.label : v + ' beats'; },
      step: (v, d) => { const list = (S().mixer.divisions || []).map(q => q.beats); if (!list.length) return v; const i = list.findIndex(b => Math.abs(b - v) < 0.001); return list[Math.max(0, Math.min(list.length - 1, (i < 0 ? 1 : i) + d))]; } },
    delayFeedback: { name: 'Repeats', fmt: v => Math.round(v * 100) + '%', step: (v, d) => Math.round(Math.max(0, Math.min(0.92, v + d * 0.04)) * 100) / 100 },
    delayTone: { name: 'Tone', fmt: v => (v >= 1000 ? (v / 1000).toFixed(1) + 'k' : Math.round(v)) + 'Hz', step: (v, d) => Math.round(Math.max(200, Math.min(16000, v * (d > 0 ? 1.15 : 1 / 1.15))) / 50) * 50 }
  };
  function fxButton(k) {
    const v = S().mixer.fx[k];
    return `<button class="f fxb" data-key="mx:fx:${k}" data-act="fx" data-fx="${k}" data-help="fx">${FX[k].name} <b>${esc(FX[k].fmt(v))}</b></button>`;
  }
  VIEWS.mixer = function () {
    const s = S();
    const strips = s.tracks.map(t => {
      const c = chan(t.id); if (!c) return '';
      const pct = Math.round(c.volume * 100);
      const pan = Math.round((c.pan || 0) * 100);
      return `<div class="mstrip${t.id === selTrack ? ' sel' : ''}">${nameButton(t, 'mx', 'mname')}` +
             `<button class="f pan" data-key="mx:p:${t.id}" data-act="pan" data-track="${t.id}" data-help="pan" aria-label="${esc(t.name)} pan">${pan === 0 ? 'C' : pan < 0 ? 'L' + (-pan) : 'R' + pan}</button>` +
             `<button class="f send" data-key="mx:r:${t.id}" data-act="rev" data-track="${t.id}" data-help="send">Rev ${Math.round((c.reverb || 0) * 100)}%</button>` +
             `<button class="f send" data-key="mx:d:${t.id}" data-act="dly" data-track="${t.id}" data-help="send">Dly ${Math.round((c.delay || 0) * 100)}%</button>` +
             `<button class="f fader" data-key="mx:v:${t.id}" data-act="vol" data-track="${t.id}" data-help="fader" aria-label="${esc(t.name)} volume ${pct}%"><span class="fill" style="height:${Math.min(100, c.volume / 1.5 * 100)}%"></span><span class="val">${pct}%</span></button>` +
             `<div class="mms">${msButtons(t, 'mx')}</div></div>`;
    }).join('');
    const mp = Math.round(s.mixer.master * 100);
    const master = `<div class="mstrip master"><div class="mname">Master</div><div class="pan blank"></div>` +
      `<button class="f fader" data-key="mx:master" data-act="master" data-help="fader" aria-label="Master volume ${mp}%"><span class="fill" style="height:${Math.min(100, s.mixer.master / 1.5 * 100)}%"></span><span class="val">${mp}%</span></button></div>`;
    const fx = s.mixer.fx;
    const fxRow = fx ? '<div class="mfx"><span class="mfxl">Reverb</span>' + ['reverbSize', 'reverbDecay', 'reverbTone'].map(fxButton).join('') +
      '<span class="mfxl">Delay</span>' + ['delayDivision', 'delayFeedback', 'delayTone'].map(fxButton).join('') + '</div>' : '';
    return `<div class="mixer">${strips}${master}</div>${fxRow}<div class="mfoot"><button class="f" data-key="mx:clear" data-act="clearsolo">Clear solo</button><span class="note">${esc(helpText('✕ on a fader or pan, then ↕ / ↔ moves it, ✕ again to keep it · {l3} mute · {r3} solo · {l2}/{r2} previous / next channel.', 'mixer'))}</span></div>`;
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
    if (o.kind === 'ctl') return paintControls();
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
    if (o && o.opts && o.opts.onClose) return o.opts.onClose();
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
    groups.unshift({ label: 'Block', items: [
      { label: v >= 0 ? 'Move this block…' : 'Draw a block from here…', sub: 'arrows, then ✕', run: () => grabStart(false) },
      { label: 'Insert a block…', sub: '□', run: () => insertMenu(t, bar) },
      { label: 'Copy', sub: 'L1', run: () => copy() },
      { label: 'Paste here', sub: clip && clip.kind === 'block' ? 'R1 · ' + clip.label : 'R1 · copy a block first', run: () => paste() }
    ] });
    // Trim from the left: the block loses its first bar and keeps playing the END of its pattern, wherever it goes later.
    const run = v >= 0 ? runAt(t, bar) : null;
    if (run && run.len > 1) groups[0].items.push({ label: 'Cut the first bar (keep the end)', sub: `bars ${run.from + 2}–${run.from + run.len} stay`, run: () => {
      const edits = [{ track: t.id, bar: run.from, v: OFF }];
      for (let i = 1; i < run.len; i++) edits.push({ track: t.id, bar: run.from + i, v: run.v, p: run.parts[i] });
      return edit('arrange.setCells', { edits: edits }).then(r => { if (r.ok) { toast(`${t.name}: the block now starts at bar ${run.from + 2} and keeps the end.`); setTimeout(() => focusCell(t.id, run.from + 1), 0); } });
    } });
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
  const hitVol = (d) => { const t = track(d.track); const x = t && t.vols && t.vols[+d.v] && t.vols[+d.v][+d.i]; return x == null ? null : x; };
  function stepMenu(d) {
    const cur = +d.code;
    openMenu('Hit type', [
      { items: [0, 1, 2, 3].map(c => ({ label: HIT_NAME[c], key: 'h' + c, on: c === cur, run: () => edit('drums.setStep', { track: d.track, v: +d.v, i: +d.i, code: c }) })) },
      { label: 'Rolls (2–4 quick hits in one step)', items: [22, 32, 42, 21, 31, 41, 23, 33, 43].map(c => ({ label: HIT_NAME[c], key: 'h' + c, on: c === cur, run: () => edit('drums.setStep', { track: d.track, v: +d.v, i: +d.i, code: c }) })) }
    ].concat(cur ? [{ label: 'This hit\'s own volume', items: [0.25, 0.5, 0.75, 1, 1.15, 1.3].map(x => ({ label: Math.round(x * 100) + '%', key: 'hv' + x,
        on: hitVol(d) != null && Math.abs(hitVol(d) - x) < 0.03, run: () => edit('drums.setStepVol', { track: d.track, v: +d.v, i: +d.i, value: x }) }))
        .concat([{ label: 'As loud as its type (soft / hit / accent)', key: 'hvx', on: hitVol(d) == null, run: () => edit('drums.setStepVol', { track: d.track, v: +d.v, i: +d.i, value: null }) }]) }] : []));
  }
  /** Change one note (its slide, its volume): fn(note) returns what to change. */
  function noteSet(trackId, i0, fn) {
    const t0 = track(trackId); const n0 = t0 && t0.patterns[t0.edit][i0]; if (!n0) return;
    const at = { s: n0.s, m: n0.m };
    return edit('notes.set', () => {
      const tt = track(trackId); if (!tt) return null;
      const notes = (tt.patterns[tt.edit] || []).map(n => ({ s: n.s, m: n.m, l: n.l, vel: n.vel, sl: n.sl, pan: n.pan }));
      const k = notes.findIndex(n => n.s === at.s && n.m === at.m); if (k < 0) return null;
      Object.assign(notes[k], fn(notes[k]));
      if (!notes[k].sl) delete notes[k].sl;
      return { track: tt.id, v: tt.edit, notes: notes };
    }).then(() => { if (overlay && overlay.refresh) { overlay.groups = overlay.refresh(); paintOverlay(focusKey()); } });
  }
  function pianoMenu(t) {
    const ni = noteAt(t, pr.s, pr.m);
    const noteGroup = ni < 0 ? [] : [{ label: 'This note', items: [
      { label: 'Move it…', sub: 'arrows, then ✕', run: () => grabStart(false) },
      { label: 'Longer', keep: true, run: () => prResize(1) },
      { label: 'Shorter', keep: true, run: () => prResize(-1) },
      { label: 'Duplicate it', sub: '□', run: () => duplicateNote() },
      { label: 'Delete it', danger: true, run: () => prToggle() }
    ].concat(t.slide ? [{ label: t.patterns[t.edit][ni].sl ? 'Slide into it: ON (✕ turns it off)' : 'Slide into it (808 glide)', keep: true,
        run: () => noteSet(t.id, ni, n => ({ sl: !n.sl })) }] : []) },
      { label: 'This note\'s volume', items: [0.2, 0.4, 0.6, 0.8, 1].map(x => ({ label: Math.round(x * 100) + '%', key: 'nv' + x, keep: true,
        on: Math.abs(((t.patterns[t.edit][ni] || {}).vel == null ? 1 : t.patterns[t.edit][ni].vel) - x) < 0.05,
        run: () => noteSet(t.id, ni, () => ({ vel: x })) })) }];
    openMenu(`${t.name} — pattern ${LET[t.edit]}`, noteGroup.concat([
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
    ]));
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
    main.dataset.scr = layout.one ? ws : '';                 // one screen at a time: the whole area takes that screen's colour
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
    if (grab) paintGrab();
    paintNow(true);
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
  // Up / down / left / right with Android TV's own rules (its FocusFinder): first anything in line with
  // you ("in the beam"), else the nearest, where being off to the side counts less than being far away.
  // Before, "down" found nothing when nothing sat exactly below, and didn't cross from window to window.
  function isCandidate(s, d, dir) {
    switch (dir) {
      case 'left': return (s.right > d.right || s.left >= d.right) && s.left > d.left;
      case 'right': return (s.left < d.left || s.right <= d.left) && s.right < d.right;
      case 'up': return (s.bottom > d.bottom || s.top >= d.bottom) && s.top > d.top;
      default: return (s.top < d.top || s.bottom <= d.top) && s.bottom < d.bottom;
    }
  }
  const sideways = (dir) => dir === 'left' || dir === 'right';
  function beamsOverlap(dir, a, b) { return sideways(dir) ? (b.bottom > a.top && b.top < a.bottom) : (b.right > a.left && b.left < a.right); }
  function towards(dir, s, d) { return dir === 'left' ? s.left >= d.right : dir === 'right' ? s.right <= d.left : dir === 'up' ? s.top >= d.bottom : s.bottom <= d.top; }
  function major(dir, s, d) { return Math.max(0, dir === 'left' ? s.left - d.right : dir === 'right' ? d.left - s.right : dir === 'up' ? s.top - d.bottom : d.top - s.bottom); }
  function majorFar(dir, s, d) { return Math.max(1, dir === 'left' ? s.left - d.left : dir === 'right' ? d.right - s.right : dir === 'up' ? s.top - d.top : d.bottom - s.bottom); }
  function minor(dir, s, d) {
    return sideways(dir) ? Math.abs((s.top + s.height / 2) - (d.top + d.height / 2)) : Math.abs((s.left + s.width / 2) - (d.left + d.width / 2));
  }
  function beamBeats(dir, s, r1, r2) {
    const in1 = beamsOverlap(dir, s, r1), in2 = beamsOverlap(dir, s, r2);
    if (in2 || !in1) return false;
    if (!towards(dir, s, r2)) return true;
    if (sideways(dir)) return true;
    return major(dir, s, r1) < majorFar(dir, s, r2);
  }
  function better(dir, s, r1, r2) {
    if (!r2) return true;
    if (beamBeats(dir, s, r1, r2)) return true;
    if (beamBeats(dir, s, r2, r1)) return false;
    const w = (r) => { const a = major(dir, s, r), b = minor(dir, s, r); return 13 * a * a + b * b; };
    return w(r1) < w(r2);
  }
  /** The control you'd land on from `cur` going `dir`, or null at the edge. */
  function nextFrom(cur, dir, pool) {
    const r = cur.getBoundingClientRect();
    let best = null, bestR = null;
    pool.forEach(el => {
      if (el === cur) return;
      const c = el.getBoundingClientRect();
      if (!c.width && !c.height) return;
      if (!isCandidate(r, c, dir)) return;
      if (better(dir, r, c, bestR)) { best = el; bestR = c; }
    });
    return best;
  }
  function move(dir) {
    const cur = document.activeElement && document.activeElement.classList.contains('f') ? document.activeElement : null;
    const pool = visibleF();
    if (!cur || pool.indexOf(cur) < 0) { focus(overlay ? pool[0] : (document.querySelector('#main .f') || document.querySelector('.nav'))); return; }
    const next = nextFrom(cur, dir, pool);
    if (next) focus(next);
  }
  /** Right stick: several items at once (four, or a whole beat / a whole octave-ish in the editors). */
  function fastMove(dir, n) {
    const a = document.activeElement;
    if (a && a.dataset && a.dataset.act === 'prgrid' && !overlay) {
      const t = prTrack(); if (!t) return;
      const steps = t.bars * S().stepsPerBar;
      if (dir === 'left') pr.s = Math.max(0, pr.s - 4); if (dir === 'right') pr.s = Math.min(steps - 1, pr.s + 4);
      if (dir === 'up') pr.m = Math.min(108, pr.m + 5); if (dir === 'down') pr.m = Math.max(12, pr.m - 5);
      return drawPiano();
    }
    // On the timeline, sideways = 4 bars along the same row (the row can be far wider than the screen).
    if (a && a.dataset && a.dataset.act === 'cell' && !overlay && (dir === 'left' || dir === 'right')) {
      const bar = Math.max(0, Math.min(S().songBars - 1, +a.dataset.bar + (dir === 'right' ? 4 : -4)));
      return focusCell(a.dataset.track, bar);
    }
    const pool = visibleF();
    let cur = a && a.classList && a.classList.contains('f') && pool.indexOf(a) >= 0 ? a : null;
    if (!cur) return move(dir);
    let last = cur;
    for (let i = 0; i < (n || 4); i++) { const nx = nextFrom(last, dir, pool); if (!nx) break; last = nx; }
    if (last !== cur) focus(last);
  }

  // ── contextual help strip ──
  const HELP = {
    cell: '✕ Bar on/off · {square} Insert 4 bars · {l1} Copy · {r1} Paste · {hold-l2} Drag (↔ move, ↕ letter) · {l2}/{r2} Section · {triangle} More · {l3} Mute · {r3} Solo',
    cellaudio: '✕ Recording on/off here · {l1} Copy · {r1} Paste · {hold-l2} Drag · {l2}/{r2} Section · {triangle} More · {l3} Mute',
    step: '✕ Hit on/off · {square} Fill · {hold-l2} ↕ soft/hit/accent/roll, ↔ nudge · {shorter}/{longer} Softer / harder · {l2}/{r2} Beat · {l1} Copy {r1} Paste · {hold-r2} Record · {l3} Mute {r3} Solo',
    letter: '✕ Play + edit · {square} Copy into a free letter · {hold-l2} drag onto another letter · {l2}/{r2} Letter · {l1} Copy {r1} Paste · {hold-r2} Record',
    track: '✕ Track menu · {l1} Copy the whole instrument (A–D) · {r1} Paste onto this one · {tup}/{tdown} Transpose · {hold-l2} ↕ move the track · {l3} Mute · {r3} Solo',
    sec: '✕ Section menu · {hold-l2} ↔ move it, L1/R1 shorter/longer · {l2}/{r2} Section',
    fader: '✕ or {hold-l2}, then ↕ Volume · {shorter}/{longer} Quieter / louder · {l2}/{r2} Next instrument · {square} Reset · {l3} Mute · {r3} Solo',
    send: '✕ or {hold-l2}, then ↕ How much of this instrument goes into the reverb / delay · {shorter}/{longer} Less / more',
    fx: '✕ or {hold-l2}, then ↕ Change the shared reverb / delay (every instrument that sends to it) · {shorter}/{longer} Less / more',
    pan: '✕ or {hold-l2}, then ↔ Pan · {shorter}/{longer} Left / right · {l2}/{r2} Next instrument · {square} Centre',
    bpm: '✕ or {hold-l2}, then ↕ Tempo · {shorter}/{longer} Slower / faster · {options} Play / Stop',
    swing: '✕ or {hold-l2}, then ↕ Swing · {shorter}/{longer} Less / more',
    kit: '✕ Pick the drum kit',
    bars: '✕ Pattern length 1, 2 or 4 bars',
    dice: '✕ A new random pattern for this letter (shaped for the sound, in the song\'s key) · ✕ again for another · Undo goes back',
    prlen: '✕ Pick the length of new notes (shorter or longer) · {shorter}/{longer} one step shorter / longer',
    prtrack: '✕ Edit this instrument',
    prgrid: '✕ Add/remove note · {shorter}/{longer} Note shorter / longer (or new notes, on an empty spot) · {hold-l2} drag the note (or the whole pattern) · {l2}/{r2} Prev/next note · {square} Duplicate note · {l1} Copy {r1} Paste · {hold-r2} Record',
    ms: '✕ Switch on / off · {l3} Mute · {r3} Solo',
    song: '✕ Open it (asks first)',
    cont: '✕ Reopen what was open before (its autosave)',
    where: '✕ Run the Studio here — the sound plays where the Studio runs',
    windows: '✕ Windows: what the TV shows, layouts, move & resize, controller guide',
    more: '✕ More on the TV: Minecraft build planner, note block songs, rhythm game, hands',
    recsong: '✕ Record the song from what you play: letters you pick and tracks you mute become the timeline',
    winframe: 'Arranging windows: L1/R1 Move earlier / later · L2/R2 Narrower / wider · □ Hide it · △ Windows menu · ✕ or ○ Done',
    mode: 'Loop parts: each track loops its letter · Play song: the timeline plays',
    ov: '✕ Choose · ○ Close · right stick Scroll · LT/RT Previous / next group',
    def: '✕ Select · right stick Fast · {l2}/{r2} Jump · {share} Next screen · {options} Play / Stop'
  };
  function help() {
    const a = document.activeElement;
    if (grab && !overlay) { $('help').textContent = grabHelp(); return; }
    if (arranging && !overlay) { $('help').textContent = HELP.winframe; return; }
    $('help').textContent = helpText(HELP[(a && a.dataset && a.dataset.help) || 'def']) + (overlay ? '' : (a && a.dataset && a.dataset.help === 'prgrid' ? '   ·   ○ Leave the grid' : '   ·   ○ Tabs'));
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
        { label: 'Arrange', items: [{ label: 'Move & resize windows', key: 'arr', sub: 'L1/R1 move · L2/R2 width · □ hide', run: startArranging }] },
        { label: 'Controller', items: [{ label: 'Controller: your buttons', key: 'guide', sub: 'the controller with every button and its job — change any of them', run: () => setTimeout(controllerGuide, 0) }] }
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
      case 'more': location.href = 'tv-more.html'; return;
      case 'where': return switchWhere(d.where);
      case 'winframe': return finishArranging();
      case 'ov': return runItem(+d.i);
      case 'dice': { const t = track(d.track); return cmd('pattern.randomize', { track: d.track, v: +d.v }).then(r => r.ok && toast(`New random ${t && t.kind === 'drum' ? 'pattern' : 'notes'} in ${LET[+d.v]}${t ? ' of ' + t.name : ''} — ✕ again for another, Undo to go back.`)); }
      case 'ctlslot': return ctlPick(d.slot);
      case 'ctlctx': overlay.ctx = d.ctx; paintOverlay(); return focus(document.querySelector(`[data-key="ctlctx:${d.ctx}"]`));
      case 'ctlreset': delete ctlUser[overlay.ctx]; ctlSave(); paintOverlay(); return toast('Back to the standard buttons for ' + CTL_CTXS.find(c => c[0] === overlay.ctx)[1].toLowerCase() + '.');
      case 'ctlresetall': ctlApply({}, 'Standard'); paintOverlay(); return toast('Every button is back to the standard layout.');
      case 'ctllayouts': return ctlLayouts();
      case 'ctldone': return closeOverlay();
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
      case 'bpm': case 'swing': case 'vol': case 'master': case 'pan': case 'rev': case 'dly': case 'fx': return grabStart(false);   // ↕ / ↔ change it, ✕ or ○ done
      case 'recsong': return recSong();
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
      case 'prlen': return openMenu('Length of new notes', [{ items: LENS.map(l => ({ label: lenName(l), key: 'n' + l, on: l === pr.len,
        run: () => { pr.len = l; render(); setTimeout(() => focus(document.querySelector('[data-key="pr:len"]')), 0); } })) }], { list: true });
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
  // ════════════════ the controller, 1 Dec 2026 ════════════════
  // Brian: "the right thumb should speed scroll ... the left thumb does the individual item scroll", LT / RT tapped
  // jump left / right (mixer: instruments · patterns: A–D · timeline: sections), LT held = drag, RT held = record,
  // L3 / R3 = mute / solo, and copying, pasting and inserting should be easy (the handoff's §5.2, §6, §9.3).
  // L1 copies, R1 pastes, □ inserts. Everything is also in the △ menus for a remote or the older app.

  const dataOf = () => { const a = document.activeElement; return a && a.dataset ? a.dataset : {}; };
  function focusCell(trackId, bar) {
    const el = document.querySelector(`[data-key="ar:c:${CSS.escape(trackId)}:${bar}"]`);
    if (el) focus(el);
  }
  function neighbourLetter(t, bar) {
    const cells = songCells(t);
    for (let d = 1; d < cells.length; d++) {
      if (cells[bar - d] && cells[bar - d].v >= 0) return cells[bar - d].v;
      if (cells[bar + d] && cells[bar + d].v >= 0) return cells[bar + d].v;
    }
    return t.edit || 0;
  }
  /** The block (a run of one letter) a bar belongs to, or null on an empty bar. */
  function joins(cells, b) {          // does bar b carry on the block of bar b - 1?
    const x = cells[b - 1], y = cells[b];
    return !!x && !!y && x.v === y.v && !((x.p != null || y.p != null) && y.ph !== x.ph + 1);
  }
  function runAt(t, bar) {
    const cells = songCells(t); const c = cells[bar];
    if (!c || c.v < 0) return null;
    let a = bar, b = bar;
    while (a > 0 && joins(cells, a)) a--;
    while (b < cells.length - 1 && joins(cells, b + 1)) b++;
    const parts = []; for (let i = a; i <= b; i++) parts.push(cells[i].ph);
    return { from: a, len: b - a + 1, v: c.v, parts: parts, fixed: cells.slice(a, b + 1).some(x => x.p != null) };
  }
  // The part a bar of a moved / copied block plays: the block's own, carrying on past its end.
  const partOf = (parts, i) => i < parts.length ? parts[i] : parts[parts.length - 1] + (i - parts.length + 1);

  // ── LT / RT tapped: jump to the previous / next big thing ──
  function jump(sign) {
    const a = document.activeElement; const d = dataOf();
    if (a && a.classList && a.classList.contains('nav')) {
      const navs = Array.prototype.slice.call(document.querySelectorAll('.nav'));
      const nx = navs[navs.indexOf(a) + sign]; if (nx) focus(nx); return;
    }
    const t = d.track ? track(d.track) : null;
    switch (d.act) {
      case 'cell': case 'secmenu': return jumpSection(d, sign);
      case 'letter': return t && jumpLetter(t, d, sign);
      case 'step': { const el = document.querySelector(`[data-key="dr:${CSS.escape(d.track)}:${Math.max(0, (Math.floor(+d.i / 4) + sign) * 4)}"]`); if (el) focus(el); return; }
      case 'prgrid': return prJumpNote(sign);
    }
    if (a && a.closest && a.closest('.mstrip')) return jumpChannel(a, sign);
    fastMove(sign < 0 ? 'left' : 'right');
  }
  function jumpSection(d, sign) {
    const secs = S().sections;
    if (d.act === 'secmenu') {
      const j = Math.max(0, Math.min(secs.length - 1, +d.i + sign));
      const el = document.querySelector(`[data-key="ar:sec:${CSS.escape(secs[j].id)}"]`); if (el) focus(el); return;
    }
    const loc = sectionAtBar(+d.bar); if (!loc) return;
    if (sign < 0 && loc.barIn > 0) return focusCell(d.track, loc.start);           // first, the start of this section
    const j = Math.max(0, Math.min(secs.length - 1, loc.index + sign));
    let start = 0; for (let k = 0; k < j; k++) start += secs[k].bars;
    focusCell(d.track, start);
  }
  function jumpLetter(t, d, sign) {
    const parts = d.key.split(':'); const v = +parts[parts.length - 1];
    const nv = (v + sign + 4) % 4;
    parts[parts.length - 1] = String(nv);
    const el = document.querySelector(`[data-key="${CSS.escape(parts.join(':'))}"]`);
    if (el) focus(el);
    return pickLetter(t.id, nv);
  }
  function jumpChannel(a, sign) {
    const strips = Array.prototype.slice.call(document.querySelectorAll('.mstrip'));
    const cur = a.closest('.mstrip'); const nx = strips[strips.indexOf(cur) + sign]; if (!nx) return;
    focus(nx.querySelector(`[data-act="${a.dataset.act}"]`) || nx.querySelector('.fader') || nx.querySelector('.f'));
  }
  function jumpGroup(sign) {
    const grids = Array.prototype.slice.call(document.querySelectorAll('#overlay .ovgrid'));
    const a = document.activeElement; const cur = a && a.closest ? a.closest('.ovgrid') : null;
    const nx = grids[grids.indexOf(cur) + sign]; if (!nx) return;
    focus(nx.querySelector('.ovi.on') || nx.querySelector('.ovi'));
  }
  function prJumpNote(sign) {
    const t = prTrack(); if (!t) return;
    const notes = (t.patterns[t.edit] || []).slice().sort((x, y) => x.s - y.s || x.m - y.m);
    const after = (n) => n.s > pr.s || (n.s === pr.s && n.m > pr.m);
    const before = (n) => n.s < pr.s || (n.s === pr.s && n.m < pr.m);
    const n = sign > 0 ? notes.find(after) : notes.slice().reverse().find(before);
    if (!n) return toast(sign > 0 ? 'No more notes to the right.' : 'No more notes to the left.');
    pr.s = n.s; pr.m = n.m; drawPiano();
  }

  // ── hold LT (or △ → Move…, or ✕ on a value): grab it, the arrows drag it, let go / ✕ drops, ○ puts it back ──
  let grab = null;
  function grabStart(byHold) {
    const d = dataOf(); let t = d.track ? track(d.track) : null;
    let g = null;
    switch (d.act) {
      case 'cell': g = t && grabBlock(t, +d.bar); break;
      case 'prgrid': g = (t = prTrack()) && grabNotes(t); break;
      case 'step': g = t && grabStep(t, +d.v, +d.i); break;
      case 'letter': g = t && t.patterns && grabLetter(t, +d.v); break;
      case 'vol': case 'master': case 'pan': case 'bpm': case 'swing': case 'rev': case 'dly': case 'fx': g = grabValue(d); break;
      case 'secmenu': g = grabSection(d.sec); break;
      case 'trackmenu': g = t && grabTrack(t); break;
    }
    if (!g) { if (byHold) toast('Hold LT on a block, note, hit, letter, fader, tempo, section or track name to drag it.'); return; }
    g.hold = !!byHold;
    grab = g;
    document.body.classList.add('grabbing');
    paintGrab(); help();
  }
  function grabEnd(commit) {
    const g = grab; if (!g) return;
    grab = null;
    document.body.classList.remove('grabbing');
    clearGrabPaint();
    if (commit && g.drop) g.drop(); else if (!commit && g.cancel) g.cancel();
    if (g.kind === 'note' || g.kind === 'notes') drawPiano();
    help();
  }
  function grabHelp() { return grab ? grab.label() + (grab.hold ? ` · let go of ${grab.holdBtn || 'LT'} to drop · ○ put it back` : ' · ✕ drop · ○ put it back') : ''; }
  function clearGrabPaint() {
    document.querySelectorAll('.ghost').forEach(e => e.remove());
    document.querySelectorAll('.lifted, .droptarget').forEach(e => e.classList.remove('lifted', 'droptarget'));
  }
  function paintGrab() {
    clearGrabPaint();
    const g = grab; if (!g) return;
    if (g.kind === 'block') {
      const first = document.querySelector(`[data-key="ar:c:${CSS.escape(g.track)}:0"]`); if (!first) return;
      const lane = first.parentNode; const px = first.offsetWidth;
      if (!g.draw) for (let b = g.from; b < g.from + g.len; b++) { const c = lane.querySelector(`[data-bar="${b}"]`); if (c) c.classList.add('lifted'); }
      const gh = document.createElement('div');
      gh.className = 'ghost v' + Math.max(0, g.v);
      gh.style.left = (g.at * px) + 'px'; gh.style.width = (g.len2 * px - 2) + 'px';
      gh.textContent = (track(g.track) || {}).kind === 'audio' ? 'on' : LET[g.v];
      lane.appendChild(gh);
      const end = lane.querySelector(`[data-bar="${Math.min(g.at + g.len2 - 1, S().songBars - 1)}"]`);
      if (end && end.scrollIntoView) end.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } else if (g.kind === 'letter') {
      const el = document.querySelector(`[data-act="letter"][data-track="${CSS.escape(g.track)}"][data-v="${g.to}"]`);
      if (el && g.to !== g.v) el.classList.add('droptarget');
    } else if (g.kind === 'step' && g.di) {
      const el = document.querySelector(`[data-key="dr:${CSS.escape(g.track)}:${g.i + g.di}"]`); if (el) el.classList.add('droptarget');
    } else if (g.kind === 'note' || g.kind === 'notes') drawPiano();
  }
  function grabBlock(t, bar) {
    const run = runAt(t, bar);
    const v = run ? run.v : (t.kind === 'audio' ? 0 : neighbourLetter(t, bar));
    const g = { kind: 'block', track: t.id, v: v, v0: v, from: run ? run.from : bar, len: run ? run.len : 1, at: run ? run.from : bar, len2: run ? run.len : 1, draw: !run,
                parts: run ? run.parts : null };
    g.move = (dir) => {
      const total = S().songBars;
      if (dir === 'left') { if (g.draw) g.len2 = Math.max(1, g.len2 - 1); else g.at = Math.max(0, g.at - 1); }
      if (dir === 'right') { if (g.draw) g.len2 = Math.min(64, g.len2 + 1); else g.at = Math.min(total, g.at + 1); }
      if ((dir === 'up' || dir === 'down') && t.kind !== 'audio') g.v = (g.v + (dir === 'up' ? 1 : 3)) % 4;
      paintGrab(); help();
    };
    g.size = (sign) => { g.len2 = Math.max(1, Math.min(64, g.len2 + sign)); paintGrab(); help(); };
    g.label = () => `${g.draw ? 'Drawing' : 'Moving'} ${t.kind === 'audio' ? 'the recording' : LET[g.v]} on ${t.name}: bars ${g.at + 1}–${g.at + g.len2}` +
      ` · ↔ ${g.draw ? 'longer / shorter' : 'move'}${t.kind === 'audio' ? '' : ' · ↕ letter'} · L1/R1 shorter / longer`;
    g.drop = () => {
      if (!g.draw && g.at === g.from && g.len2 === g.len && g.v === g.v0) return;
      const keep = {}; for (let b = g.at; b < g.at + g.len2; b++) keep[b] = true;
      const edits = [];
      if (!g.draw) for (let b = g.from; b < g.from + g.len; b++) if (!keep[b]) edits.push({ track: t.id, bar: b, v: OFF });
      for (let b = g.at; b < g.at + g.len2; b++) {
        const e = { track: t.id, bar: b, v: g.v };
        if (!g.draw && g.parts) e.p = partOf(g.parts, b - g.at);     // it plays the same part wherever it lands
        edits.push(e);
      }
      return edit('arrange.setCells', { edits: edits }).then(r => {
        if (!r.ok) return;
        toast(`${t.kind === 'audio' ? 'Recording' : LET[g.v]} on ${t.name}: bars ${g.at + 1}–${g.at + g.len2}.`);
        setTimeout(() => focusCell(t.id, g.at), 0);
      });
    };
    return g;
  }
  function grabNotes(t) {
    const v = t.edit; const steps = t.bars * S().stepsPerBar;
    const i = noteAt(t, pr.s, pr.m);
    if (i >= 0) {
      const n0 = t.patterns[v][i];
      const g = { kind: 'note', track: t.id, v: v, i: i, n0: { s: n0.s, m: n0.m, l: n0.l, vel: n0.vel, sl: n0.sl, pan: n0.pan }, ds: 0, dm: 0, dl: 0 };
      const fit = () => {
        g.ds = Math.max(-g.n0.s, Math.min(steps - g.n0.s - 1, g.ds));
        g.dm = Math.max(12 - g.n0.m, Math.min(108 - g.n0.m, g.dm));
        g.dl = Math.max(1 - g.n0.l, Math.min(steps - (g.n0.s + g.ds) - g.n0.l, g.dl));
      };
      g.move = (dir) => {
        if (dir === 'left') g.ds--; if (dir === 'right') g.ds++; if (dir === 'up') g.dm++; if (dir === 'down') g.dm--;
        fit(); pr.s = g.n0.s + g.ds; pr.m = g.n0.m + g.dm; drawPiano(); help();
      };
      g.size = (sign) => { g.dl += sign; fit(); drawPiano(); help(); };
      g.ghost = () => [{ s: g.n0.s + g.ds, m: g.n0.m + g.dm, l: g.n0.l + g.dl }];
      g.label = () => `Moving a note: ${noteName(g.n0.m + g.dm)}, ${lenName(g.n0.l + g.dl)} · ↔ time · ↕ pitch · L1/R1 shorter / longer`;
      g.drop = () => {
        if (!g.ds && !g.dm && !g.dl) return;
        return edit('notes.set', () => {
          const tt = track(t.id); if (!tt) return null;
          const notes = (tt.patterns[v] || []).map(n => ({ s: n.s, m: n.m, l: n.l, vel: n.vel, sl: n.sl, pan: n.pan }));
          const k = notes.findIndex(n => n.s === g.n0.s && n.m === g.n0.m); if (k < 0) return null;
          notes[k] = { s: g.n0.s + g.ds, m: g.n0.m + g.dm, l: g.n0.l + g.dl, vel: g.n0.vel, sl: g.n0.sl, pan: g.n0.pan };
          return { track: t.id, v: v, notes: notes, audition: g.dm ? g.n0.m + g.dm : undefined };
        });
      };
      return g;
    }
    if (!(t.patterns[v] || []).length) { toast('This pattern has no notes yet — ✕ adds one.'); return null; }
    const g = { kind: 'notes', track: t.id, v: v, ds: 0, dm: 0 };
    const shifted = () => (track(t.id).patterns[v] || []).map(n => {
      const s = ((n.s + g.ds) % steps + steps) % steps;
      return { s: s, m: Math.max(0, Math.min(127, n.m + g.dm)), l: Math.max(1, Math.min(n.l, steps - s)), vel: n.vel, sl: n.sl, pan: n.pan };
    });
    g.move = (dir) => { if (dir === 'left') g.ds--; if (dir === 'right') g.ds++; if (dir === 'up') g.dm++; if (dir === 'down') g.dm--; drawPiano(); help(); };
    g.ghost = shifted;
    g.label = () => `Moving all of ${LET[v]}: ${g.dm > 0 ? '+' : ''}${g.dm} semitone${Math.abs(g.dm) === 1 ? '' : 's'}, ${g.ds > 0 ? '+' : ''}${g.ds} step${Math.abs(g.ds) === 1 ? '' : 's'} · ↕ transpose · ↔ shift in time`;
    g.drop = () => { if (!g.ds && !g.dm) return; return edit('notes.set', () => (track(t.id) ? { track: t.id, v: v, notes: shifted() } : null)); };
    return g;
  }
  function stepCodes(t, v) { return (t.patterns[v] || []).slice(); }
  function adjustStep(trackId, v, at, sign) {
    // off → soft → hit → accent → roll ×2 → ×3 → ×4 (and back down); stops at the ends
    return edit('drums.setStep', () => {
      const t = track(trackId); if (!t) return null;
      const cur = (t.patterns[v] || [])[at] || 0;
      let i = HIT_CYCLE.indexOf(cur);
      if (i < 0) i = HIT_CYCLE.indexOf(cur % 10 === 1 ? 1 : cur % 10 === 3 ? 3 : 2);
      const j = Math.max(0, Math.min(HIT_CYCLE.length - 1, i + sign));
      if (j === i) return null;
      return { track: trackId, v: v, i: at, code: HIT_CYCLE[j] };
    });
  }
  function grabStep(t, v, i) {
    const len = (t.patterns[v] || []).length;
    const g = { kind: 'step', track: t.id, v: v, i: i, di: 0 };
    g.move = (dir) => {
      if (dir === 'up' || dir === 'down') return adjustStep(t.id, v, i + g.di, dir === 'up' ? 1 : -1);
      g.di = Math.max(-i, Math.min(len - 1 - i, g.di + (dir === 'right' ? 1 : -1)));
      paintGrab(); help();
    };
    g.label = () => `Hit on step ${i + g.di + 1}: ↕ off · soft · hit · accent · rolls · ↔ nudge it${g.di ? ' (' + (g.di > 0 ? '+' : '') + g.di + ')' : ''}`;
    g.drop = () => {
      if (!g.di) return;
      const tt = track(t.id); if (!tt) return;
      const steps = stepCodes(tt, v); const code = steps[i];
      if (!code) return toast('No hit there to move.');
      steps[i] = 0; steps[i + g.di] = code;
      return cmd('pattern.paste', { track: t.id, v: v, bars: tt.bars, steps: steps }).then(r => r.ok && setTimeout(() => {
        const el = document.querySelector(`[data-key="dr:${CSS.escape(t.id)}:${i + g.di}"]`); if (el) focus(el);
      }, 0));
    };
    return g;
  }
  function grabLetter(t, v) {
    const g = { kind: 'letter', track: t.id, v: v, to: v };
    g.move = (dir) => {
      if (dir === 'left' || dir === 'right') { g.to = (g.to + (dir === 'right' ? 1 : 3)) % 4; paintGrab(); help(); return; }
      if (t.kind !== 'synth') return;
      const by = dir === 'up' ? 1 : -1;
      return edit('notes.set', () => {
        const tt = track(t.id); if (!tt) return null;
        const p = tt.patterns[v] || []; if (!p.length) return null;
        return { track: t.id, v: v, notes: p.map(n => ({ s: n.s, m: Math.max(0, Math.min(127, n.m + by)), l: n.l, vel: n.vel, sl: n.sl, pan: n.pan })) };
      }).then(r => r && r.ok && toast(`${LET[v]} of ${t.name} ${by > 0 ? 'up' : 'down'} a semitone.`));
    };
    g.label = () => (g.to === v
      ? `Letter ${LET[v]}: ↔ pick a letter to copy it onto${t.kind === 'synth' ? ' · ↕ transpose it' : ''}`
      : `Copy ${LET[v]} onto ${LET[g.to]}${t.filled[g.to] ? ' (replaces what is there)' : ''}`);
    g.drop = () => {
      if (g.to === v) return;
      return edit('pattern.copy', { track: t.id, from: v, to: g.to }).then(r => r.ok && toast(`Copied ${LET[v]} onto ${LET[g.to]} — Undo brings ${LET[g.to]} back.`));
    };
    return g;
  }
  let fxKey = null;                    // which shared effect knob a value grab is on
  function adjustValue(act, trackId, sign) {
    const s = S(); if (!s) return;
    switch (act) {
      case 'bpm': return cmd('transport.setBpm', { bpm: Math.max(40, Math.min(220, s.transport.bpm + sign)) });
      case 'swing': return cmd('project.setSwing', { value: Math.round(Math.max(0, Math.min(0.6, (s.swing || 0) + sign * 0.05)) * 100) / 100 });
      case 'vol': { const c = chan(trackId); if (!c) return; return cmd('mixer.setVolume', { track: c.id, value: Math.round(Math.max(0, Math.min(1.5, c.volume + sign * 0.05)) * 100) / 100 }); }
      case 'master': return cmd('mixer.setMaster', { value: Math.round(Math.max(0, Math.min(1.5, s.mixer.master + sign * 0.05)) * 100) / 100 });
      case 'pan': { const c = chan(trackId); if (!c) return; return cmd('mixer.setPan', { track: c.id, value: Math.round(Math.max(-1, Math.min(1, (c.pan || 0) + sign * 0.1)) * 10) / 10 }); }
      case 'rev': case 'dly': { const c = chan(trackId); if (!c) return; const which = act === 'rev' ? 'reverb' : 'delay';
        return cmd('mixer.setSend', { track: c.id, which: which, value: Math.round(Math.max(0, Math.min(1, (c[which] || 0) + sign * 0.05)) * 100) / 100 }); }
      case 'fx': { const k = fxKey; const fx = s.mixer.fx; if (!fx || !FX[k]) return; return cmd('fx.set', { key: k, value: FX[k].step(fx[k], sign) }); }
    }
  }
  function grabValue(d) {
    if (d.act === 'fx') fxKey = d.fx;
    const name = { vol: 'Volume', master: 'Master volume', pan: 'Pan', bpm: 'Tempo', swing: 'Swing', rev: 'Reverb on this instrument', dly: 'Delay on this instrument',
                   fx: d.fx && FX[d.fx] ? (d.fx.indexOf('reverb') === 0 ? 'Reverb ' : 'Delay ') + FX[d.fx].name.toLowerCase() : 'Effect' }[d.act];
    const g = { kind: 'value', act: d.act, track: d.track };
    g.move = (dir) => adjustValue(d.act, d.track, (dir === 'up' || dir === 'right') ? 1 : -1);
    g.label = () => `${name}: ↕ or ↔ to change`;
    return g;
  }
  function grabSection(secId) {
    const g = { kind: 'section', sec: secId };
    const at = () => S().sections.findIndex(x => x.id === secId);
    g.move = (dir) => {
      if (dir !== 'left' && dir !== 'right') return;
      const i = at(); if (i < 0) return;
      return cmd('section.move', { index: i, dir: dir === 'left' ? -1 : 1 });
    };
    g.size = (sign) => { const sec = S().sections.find(x => x.id === secId); if (sec) return cmd('section.setBars', { section: secId, bars: Math.max(1, Math.min(64, sec.bars + sign)) }); };
    g.label = () => { const sec = S().sections.find(x => x.id === secId) || {}; return `Section "${sec.name}" (${sec.bars} bars): ↔ move it · L1/R1 shorter / longer`; };
    return g;
  }
  function grabTrack(t) {
    const g = { kind: 'track', track: t.id };
    g.move = (dir) => { if (dir === 'up' || dir === 'down') return cmd('track.move', { track: t.id, dir: dir === 'up' ? -1 : 1 }); };
    g.label = () => `Moving ${t.name}: ↕ up / down the list`;
    return g;
  }

  // ── L1 copy · R1 paste ──
  let clip = null;
  function patternClip(t, v) {
    const p = t.patterns[v] || [];
    return t.kind === 'drum'
      ? { kind: 'pattern', trackKind: 'drum', bars: t.bars, steps: p.slice(), label: `${t.name} ${LET[v]}` }
      : { kind: 'pattern', trackKind: 'synth', bars: t.bars, notes: p.map(n => ({ s: n.s, m: n.m, l: n.l, vel: n.vel, sl: n.sl, pan: n.pan })), label: `${t.name} ${LET[v]}` };
  }
  function copy() {
    const d = dataOf(); let t = d.track ? track(d.track) : null;
    switch (d.act) {
      case 'cell': {
        const run = t && runAt(t, +d.bar);
        if (!run) return toast('Nothing on this bar to copy — move onto a block.');
        clip = { kind: 'block', v: run.v, len: run.len, parts: run.parts, label: `block ${t.kind === 'audio' ? '(recording)' : LET[run.v]}, ${run.len} bar${run.len === 1 ? '' : 's'}` };
        break;
      }
      case 'letter': case 'step': if (!t || !t.patterns) return; clip = patternClip(t, d.act === 'letter' ? +d.v : +d.v); break;
      case 'prgrid': {
        t = prTrack(); if (!t) return;
        const i = noteAt(t, pr.s, pr.m);
        if (i >= 0) { const n = t.patterns[t.edit][i]; clip = { kind: 'note', l: n.l, vel: n.vel, label: `note ${noteName(n.m)}` }; }
        else clip = patternClip(t, t.edit);
        break;
      }
      case 'trackmenu': {
        if (!t || !t.patterns) return toast('Recordings copy as blocks on the timeline.');
        clip = { kind: 'track', trackKind: t.kind, bars: t.bars, pats: t.patterns.map((p, v) => patternClip(t, v)), label: `whole ${t.name} (A–D)` };
        break;
      }
      case 'vol': case 'pan': { const c = chan(d.track); if (!c) return; clip = { kind: 'mix', volume: c.volume, pan: c.pan || 0, label: `mix (${Math.round(c.volume * 100)}%)` }; break; }
      default: return toast('L1 copies a block, a pattern (on a letter or in an editor), a note or a fader — move onto one first.');
    }
    toast(`Copied the ${clip.label} — R1 pastes it.`);
  }
  function paste() {
    if (!clip) return toast('Nothing copied yet — L1 copies.');
    const d = dataOf(); let t = d.track ? track(d.track) : null;
    if (clip.kind === 'block') {
      if (d.act !== 'cell' || !t) return toast('A block pastes onto a bar in Arrange.');
      const bar = +d.bar; const v = t.kind === 'audio' ? 0 : clip.v; const edits = [];
      for (let b = 0; b < clip.len; b++) edits.push(clip.parts ? { track: t.id, bar: bar + b, v: v, p: partOf(clip.parts, b) } : { track: t.id, bar: bar + b, v: v });
      return edit('arrange.setCells', { edits: edits }).then(r => r.ok && toast(`Pasted the ${clip.label} at bar ${bar + 1}.`));
    }
    if (clip.kind === 'track') {
      if (d.act === 'prgrid') t = prTrack();
      if (!t || !t.patterns) return toast('A whole instrument pastes onto another instrument (its name, a letter, its lane).');
      if (t.kind !== clip.trackKind) return toast(clip.trackKind === 'drum' ? 'Those are drum hits — paste them onto a drum lane.' : 'Those are notes — paste them onto an instrument.');
      return clip.pats.reduce((pr0, pc, v) => pr0.then(() => cmd('pattern.paste', Object.assign({ track: t.id, v: v, bars: pc.bars }, pc.trackKind === 'drum' ? { steps: pc.steps } : { notes: pc.notes }))),
        Promise.resolve()).then(() => toast(`Pasted the ${clip.label} into ${t.name} — A, B, C and D. Undo puts them back.`));
    }
    if (clip.kind === 'pattern') {
      if (d.act === 'prgrid') t = prTrack();
      if (!t || !t.patterns) return toast('A pattern pastes onto a letter, an instrument\'s name or lane, or the piano roll.');
      if (t.kind !== clip.trackKind) return toast(clip.trackKind === 'drum' ? 'Those are drum hits — paste them onto a drum lane.' : 'Those are notes — paste them onto an instrument.');
      const v = d.act === 'letter' ? +d.v : t.edit;
      const body = Object.assign({ track: t.id, v: v, bars: clip.bars }, clip.trackKind === 'drum' ? { steps: clip.steps } : { notes: clip.notes });
      return cmd('pattern.paste', body).then(r => r.ok && toast(`Pasted ${clip.label} into ${LET[v]} of ${t.name}.`));
    }
    if (clip.kind === 'note') {
      t = prTrack();
      if (d.act !== 'prgrid' || !t) return toast('A note pastes into the piano roll.');
      const at = { s: pr.s, m: pr.m };
      return edit('notes.set', () => {
        const tt = track(t.id); if (!tt) return null;
        const steps = tt.bars * S().stepsPerBar;
        const notes = (tt.patterns[tt.edit] || []).map(n => ({ s: n.s, m: n.m, l: n.l, vel: n.vel, sl: n.sl, pan: n.pan }));
        notes.push({ s: at.s, m: at.m, l: Math.max(1, Math.min(clip.l, steps - at.s)), vel: clip.vel });
        return { track: tt.id, v: tt.edit, notes: notes, audition: at.m };
      });
    }
    if (clip.kind === 'mix') {
      if (!d.track || !chan(d.track)) return toast('The mix pastes onto a mixer strip.');
      return cmd('mixer.setVolume', { track: d.track, value: clip.volume }).then(() => cmd('mixer.setPan', { track: d.track, value: clip.pan })).then(() => toast('Pasted the mix.'));
    }
  }

  // ── □ insert: a 4-bar block on the timeline, fill a drum lane, a free letter, duplicate a note ──
  let insertBars = 4;
  function insert() {
    const d = dataOf(); const t = d.track ? track(d.track) : null;
    switch (d.act) {
      case 'cell': return t && insertMenu(t, +d.bar);
      case 'letter': return t && t.patterns && copyToFree(t, +d.v);
      case 'step': return t && fillMenu(t, +d.v, +d.i);
      case 'prgrid': return duplicateNote();
      case 'vol': return cmd('mixer.setVolume', { track: d.track, value: 1 }).then(r => r.ok && toast('Volume back to 100%.'));
      case 'pan': return cmd('mixer.setPan', { track: d.track, value: 0 }).then(r => r.ok && toast('Pan back to the centre.'));
    }
    toast('□ inserts: a block on the timeline · fills a drum lane · copies a letter into a free one · duplicates a note.');
  }
  function insertMenu(t, bar) {
    const audio = t.kind === 'audio';
    const build = () => [
      { label: `Put a ${insertBars}-bar block at bar ${bar + 1} — pick its letter`, items: (audio ? [{ v: 0, label: 'On' }] : LET.map((L, i) => ({ v: i, label: L }))).map(c => ({
        label: c.label, key: 'i' + c.v, sub: !audio && !t.filled[c.v] ? 'empty' : '',
        run: () => {
          const edits = []; for (let b = 0; b < insertBars; b++) edits.push({ track: t.id, bar: bar + b, v: c.v });
          return edit('arrange.setCells', { edits: edits }).then(r => r.ok && toast(`${audio ? 'Recording' : c.label} on ${t.name}, bars ${bar + 1}–${bar + insertBars}.`));
        } })) },
      { label: 'Length', items: [1, 2, 4, 8, 16].map(b => ({ label: b + (b === 1 ? ' bar' : ' bars'), key: 'n' + b, on: insertBars === b, keep: true, run: () => { insertBars = b; } })) }
    ];
    openMenu(`Insert on ${t.name}`, build());
    overlay.refresh = build;
  }
  function copyToFree(t, v) {
    if (!t.filled[v]) return toast(`${LET[v]} is empty — nothing to copy.`);
    const to = [0, 1, 2, 3].find(x => x !== v && !t.filled[x]);
    if (to == null) return toast('All four letters have something in them — hold LT on a letter and drag it onto another to replace it.');
    return edit('pattern.copy', { track: t.id, from: v, to: to }).then(r => r.ok && toast(`Copied ${LET[v]} into ${LET[to]} — change it for a variation.`));
  }
  function fillMenu(t, v, i) {
    const code0 = (t.patterns[v] || [])[i] || 2;
    const fill = (every) => {
      const tt = track(t.id); if (!tt) return;
      const steps = stepCodes(tt, v);
      for (let k = 0; k < steps.length; k++) if (((k - i) % every + every) % every === 0) steps[k] = code0;
      return cmd('pattern.paste', { track: t.id, v: v, bars: tt.bars, steps: steps }).then(r => r.ok && toast('Filled.'));
    };
    openMenu(`Fill ${t.name} ${LET[v]} from step ${i + 1}`, [
      { items: [['Every step', 1], ['Every 2 steps (eighths)', 2], ['Every beat', 4], ['Every 2 beats', 8], ['Every bar', 16]].map(x => ({ label: x[0], key: 'f' + x[1], run: () => fill(x[1]) })) },
      { items: [{ label: 'Clear the lane…', key: 'clr', danger: true, run: () => confirmBox(`Clear ${t.name} ${LET[v]}?`, 'Every hit goes. Locked ones stay. Undo brings them back.', 'Clear it', () => edit('pattern.clear', { track: t.id, v: v })) }] }
    ]);
  }
  function duplicateNote() {
    const t = prTrack(); if (!t) return;
    const i = noteAt(t, pr.s, pr.m);
    if (i < 0) return toast('□ duplicates the note under the cursor — move onto a note (LT/RT jump between them).');
    const n = t.patterns[t.edit][i]; const steps = t.bars * S().stepsPerBar;
    if (n.s + n.l >= steps) return toast('No room after this note.');
    const at = { s: n.s + n.l, m: n.m, l: Math.min(n.l, steps - n.s - n.l), vel: n.vel, sl: n.sl, pan: n.pan };
    return edit('notes.set', () => {
      const tt = track(t.id); if (!tt) return null;
      const notes = (tt.patterns[tt.edit] || []).map(x => ({ s: x.s, m: x.m, l: x.l, vel: x.vel }));
      notes.push(at);
      return { track: tt.id, v: tt.edit, notes: notes, audition: at.m };
    }).then(r => { if (r && r.ok) { pr.s = at.s; drawPiano(); } });
  }

  // ── L3 mute · R3 solo — whatever you're on ──
  function muteSolo(which) {
    const d = dataOf();
    const id = d.act === 'prgrid' ? pr.track : (d.track || selTrack);
    const t = track(id); const c = chan(id); if (!t || !c) return toast('Move onto a track first.');
    if (which === 'mute') return cmd('mixer.setMute', { track: id, on: !c.muted }).then(r => r.ok && toast(`${t.name}: ${c.muted ? 'back on' : 'muted'}`));
    return cmd('mixer.setSolo', { track: id, on: !c.soloed }).then(r => r.ok && toast(`${t.name}: ${c.soloed ? 'solo off' : 'solo'}`));
  }

  // ── hold RT: record the mic into the pattern you're on (hum → notes, taps → hits); let go to stop ──
  let recHeld = null;
  function recStart() {
    const d = dataOf();
    const id = d.act === 'prgrid' ? pr.track : (d.track || selTrack);
    const t = track(id);
    if (!t || (t.kind !== 'drum' && t.kind !== 'synth')) return toast('Hold RT on a drum lane or an instrument to record into it.');
    recHeld = { track: t.id };
    document.body.classList.add('recording');
    const stopBy = btnFor('hold-r2') ? 'Let go of ' + btnFor('hold-r2').replace('hold ', '') : btnFor('rectoggle') ? 'Press ' + btnFor('rectoggle') + ' again' : 'Let go';
    toast(`● Recording into ${LET[t.edit]} of ${t.name} — ${t.kind === 'drum' ? 'tap or beatbox' : 'hum or sing'}. ${stopBy} to stop.`);
    cmd('voice.start', { track: t.id }, { timeout: 20000 }).then(r => { if (!r.ok) { recHeld = null; document.body.classList.remove('recording'); } });
  }
  function recStop() {
    if (!recHeld) return;
    recHeld = null;
    document.body.classList.remove('recording');
    toast('Finishing the take…');
    cmd('voice.stop', {}, { timeout: 30000 }).then(r => {
      if (r.ok) toast(`Put ${r.payload.count} ${r.payload.kind === 'drum' ? 'hits' : 'notes'} into ${LET[r.payload.letter]} — it keeps looping. Undo takes it back.`);
    });
  }

  // ── ● Rec song: what you play becomes the timeline ──
  function recSong() {
    const s = S(); if (!s) return;
    if (s.transport.recording) {
      return cmd('song.record', { on: false }).then(r => r.ok && toast(`Recorded ${r.payload.bars} bar${r.payload.bars === 1 ? '' : 's'}. Play song to hear it — Undo brings the old song back.`));
    }
    confirmBox('Record the song from what you play?',
      'Loop parts plays from the top and every bar is written into the timeline: the letter each track plays, and nothing while a track is muted (L3). Press Stop to finish. It replaces the timeline — Undo brings the old one back.',
      'Start recording', () => cmd('song.record', { on: true }).then(r => r.ok && toast('● Recording the song — pick letters (LT/RT on Patterns) and mute tracks (L3) as you go.')));
  }

  // ── the controller guide (▦ Windows → Controller guide): every button, and which one you just pressed ──
  // ── Your buttons (Brian, 2 Dec 2026: "the button layout editable in the settings, like modern games do with the
  // controller shown with lines to each button"). Each button (and LT / RT held) does a job; a screen can give a button
  // a different job than the rest (the piano roll's LT / RT make notes shorter / longer). ✕ and ○ stay put, so a
  // layout can never lock you out. Saved on the TV. In pop-ups and while arranging windows the buttons keep their own meaning.
  const CTL_KEY = 'bhs.tv.controls.v1';
  const CTL_SLOTS = [
    { id: 'hold-l2', btn: 'hold LT', name: 'LT held', side: 'l', hold: true, at: [372, 86] },
    { id: 'l2', btn: 'LT', name: 'LT tap', side: 'l', at: [372, 96] },
    { id: 'l1', btn: 'L1', name: 'L1', side: 'l', at: [372, 124] },
    { id: 'share', btn: 'Share', name: 'Share', side: 'l', at: [432, 168] },
    { id: 'move', btn: 'D-pad', name: 'D-pad / left stick', side: 'l', fixed: 'Move one item', at: [372, 234] },
    { id: 'l3', btn: 'L3', name: 'L3 (press the left stick)', side: 'l', at: [446, 322] },
    { id: 'hold-r2', btn: 'hold RT', name: 'RT held', side: 'r', hold: true, at: [628, 86] },
    { id: 'r2', btn: 'RT', name: 'RT tap', side: 'r', at: [628, 96] },
    { id: 'r1', btn: 'R1', name: 'R1', side: 'r', at: [628, 124] },
    { id: 'options', btn: 'Options', name: 'Options', side: 'r', at: [568, 168] },
    { id: 'triangle', btn: '△', name: '△', side: 'r', at: [630, 196] },
    { id: 'back', btn: '○', name: '○', side: 'r', fixed: 'Back / close / cancel', at: [666, 234] },
    { id: 'select', btn: '✕', name: '✕', side: 'r', fixed: 'Do it: on / off, open, pick', at: [630, 272] },
    { id: 'square', btn: '□', name: '□', side: 'r', at: [594, 234] },
    { id: 'r3', btn: 'R3', name: 'R3 (press the right stick)', side: 'r', at: [554, 322] },
    { id: 'fast', btn: 'Right stick', name: 'Right stick', side: 'r', fixed: 'Move fast (push further = faster)', at: [554, 322] }
  ];
  const CTL_FNS = {
    triangle: 'Menu for this thing', square: 'Insert / fill / duplicate', l1: 'Copy', r1: 'Paste',
    l2: 'Jump back (section, letter, beat, note, channel)', r2: 'Jump forward',
    shorter: 'Shorter / lower (note length, hit, value)', longer: 'Longer / higher',
    l3: 'Mute', r3: 'Solo', options: 'Play / stop', share: 'Next screen', undo: 'Undo', redo: 'Redo',
    rectoggle: 'Record: tap to start, tap again to stop', tup: 'Transpose up a semitone', tdown: 'Transpose down a semitone', oup: 'Transpose up an octave', odown: 'Transpose down an octave',
    'hold-l2': 'Grab and drag (while held)', 'hold-r2': 'Record: hum / tap (while held)', none: 'Nothing'
  };
  const CTL_HOLD_FNS = ['hold-l2', 'hold-r2', 'none'];
  const CTL_TAP_FNS = ['triangle', 'square', 'l1', 'r1', 'l2', 'r2', 'shorter', 'longer', 'tup', 'tdown', 'oup', 'odown', 'rectoggle', 'l3', 'r3', 'options', 'share', 'undo', 'redo', 'none'];
  const CTL_CTXS = [['all', 'Every screen'], ['arrange', 'Arrange'], ['patterns', 'Patterns'], ['drums', 'Drum machine'], ['piano', 'Piano roll'], ['mixer', 'Mixer']];
  const CTL_DEFAULT = {
    all: { triangle: 'triangle', square: 'square', l1: 'l1', r1: 'r1', l2: 'l2', r2: 'r2', 'hold-l2': 'hold-l2', 'hold-r2': 'hold-r2',
           l3: 'l3', r3: 'r3', options: 'options', share: 'share' },
    piano: { l2: 'shorter', r2: 'longer' }                 // Brian, 2 Dec: not "next note" on the triggers in the piano roll
  };
  let ctlUser = (() => { try { return JSON.parse(localStorage.getItem(CTL_KEY)) || {}; } catch (_) { return {}; } })();
  function ctlSave() { try { localStorage.setItem(CTL_KEY, JSON.stringify(ctlUser)); } catch (_) {} }
  // Ready-made layouts (Brian, 2 Dec 2026: "add presets", like GTA's / Fortnite's) and his own saved ones.
  const CTL_PRESETS = [
    { id: 'standard', name: 'Standard', sub: 'LT / RT jump (note length in the piano roll), hold LT drag, hold RT record, L1 / R1 copy / paste', map: {} },
    { id: 'gadget', name: 'Gadget style', sub: 'like Korg Gadget: □ menu, △ play / stop, Options insert, LT / RT shorter / longer everywhere',
      map: { all: { square: 'triangle', triangle: 'options', options: 'square', l2: 'shorter', r2: 'longer' } } },
    { id: 'transpose', name: 'Triggers = transpose', sub: 'LT / RT down / up a semitone; in the piano roll L3 / R3 down / up an octave',
      map: { all: { l2: 'tdown', r2: 'tup' }, patterns: { l2: 'tdown', r2: 'tup' }, piano: { l2: 'tdown', r2: 'tup', l3: 'odown', r3: 'oup' } } },
    { id: 'noholds', name: 'No holding', sub: 'LT / RT are plain taps (no waiting); drag from the △ menu; R3 = tap to record, tap to stop (solo: the S button)',
      map: { all: { 'hold-l2': 'none', 'hold-r2': 'none', r3: 'rectoggle' } } }
  ];
  const CTL_SAVED_KEY = 'bhs.tv.controls.saved', CTL_NAME_KEY = 'bhs.tv.controls.name';
  const ctlSaved = () => { try { return JSON.parse(localStorage.getItem(CTL_SAVED_KEY)) || {}; } catch (_) { return {}; } };
  const ctlName = () => { try { return localStorage.getItem(CTL_NAME_KEY) || 'Standard'; } catch (_) { return 'Standard'; } };
  function ctlSetName(n) { try { localStorage.setItem(CTL_NAME_KEY, n); } catch (_) {} }
  function ctlApply(map, name) { ctlUser = JSON.parse(JSON.stringify(map || {})); ctlSave(); ctlSetName(name); help(); render(); }
  function ctlCtx() { return ws === 'songs' ? 'all' : ws; }
  /** The job a button does on a screen: your choice for that screen, else its default, else your choice for every screen, else the default. */
  function ctlFn(ctx, slot) {
    const pick = (o) => o && o[ctx] && o[ctx][slot];
    return pick(ctlUser) || (ctx !== 'all' && CTL_DEFAULT[ctx] && CTL_DEFAULT[ctx][slot]) || (ctlUser.all && ctlUser.all[slot]) || CTL_DEFAULT.all[slot] || 'none';
  }
  /** Which button does a job here ("L1", "hold LT"), or '' if none. */
  function btnFor(fn, ctx) {
    ctx = ctx || ctlCtx();
    const sl = CTL_SLOTS.find(x => !x.fixed && ctlFn(ctx, x.id) === fn);
    return sl ? sl.btn : '';
  }
  /** Help text with {job} replaced by the button that does it; a part whose job has no button is left out. */
  function helpText(str, ctx) {
    return String(str).split(' · ').map(part => {
      let missing = false;
      const out = part.replace(/\{([a-z0-9-]+)\}/g, (_, fn) => { const b = btnFor(fn, ctx); if (!b) missing = true; return b; });
      return missing ? null : out;
    }).filter(x => x !== null).join(' · ');
  }
  /** A button press as the controller sends it -> the job it does here. Holds and let-gos follow the job of the held button. */
  function ctlTranslate(action) {
    const m = /^(hold|release)-(l2|r2)$/.exec(action);
    if (m) {
      const fn = ctlFn(ctlCtx(), 'hold-' + m[2]);
      if (m[1] === 'release') return fn === 'none' ? null : fn.replace('hold-', 'release-');
      if (fn === 'none') { const tap = ctlFn(ctlCtx(), m[2]); return tap === 'none' ? null : tap; }   // no hold job: holding = tapping
      return fn;
    }
    if (overlay || arranging || grab) return action;
    if (CTL_SLOTS.some(x => x.id === action && !x.fixed)) { const fn = ctlFn(ctlCtx(), action); return fn === 'none' ? null : fn; }
    return action;
  }
  /** Shorter / longer: whatever "how much" the thing you're on has. */
  function nudge(sign) {
    const a = document.activeElement; const d = (a && a.dataset) || {};
    if (d.act === 'prgrid' || d.act === 'prlen') return prResize(sign);
    if (d.act === 'step') return adjustStep(d.track, +d.v, +d.i, sign);
    if (d.act === 'fx') fxKey = d.fx;
    if (['bpm', 'swing', 'vol', 'master', 'pan', 'rev', 'dly', 'fx'].indexOf(d.act) >= 0) return adjustValue(d.act, d.track, sign);
    toast('Shorter / longer works on notes, hits, faders, pan, tempo and swing.');
  }

  // The Controller screen: the DualShock with a line to every button and the job it does on the screen picked above.
  function controlsScreen(ctx, focusSlot, backKey) {
    const back = backKey || (overlay && overlay.kind === 'ctl' ? overlay.back : focusKey());
    overlay = { kind: 'ctl', ctx: ctx || ctlCtx(), back: back, opts: {}, items: [], focusSlot: focusSlot };
    paintOverlay();
  }
  function paintControls() {
    const o = overlay; const box = $('overlay');
    const W = 1500, H = 600, OX = 250;            // the controller sits in the middle third; job labels left and right
    const rows = { l: CTL_SLOTS.filter(x => x.side === 'l'), r: CTL_SLOTS.filter(x => x.side === 'r') };
    const rowY = (list, i) => 30 + i * ((H - 60) / Math.max(1, list.length - 1));
    let lines = '', labels = '';
    ['l', 'r'].forEach(side => rows[side].forEach((sl, i) => {
      const y = rowY(rows[side], i), x = side === 'l' ? 375 : 1125, px = sl.at[0] + OX, py = sl.at[1];
      lines += `<path d="M${x} ${y} L${side === 'l' ? 440 : 1060} ${y} L${px} ${py}" class="cl${sl.fixed ? ' fx' : ''}" data-slot="${sl.id}"/>` +
               `<circle cx="${px}" cy="${py}" r="6" class="cd" data-slot="${sl.id}"/>`;
      const fn = sl.fixed ? null : ctlFn(o.ctx, sl.id);
      const mine = !sl.fixed && ((ctlUser[o.ctx] && ctlUser[o.ctx][sl.id]) || (o.ctx !== 'all' && fn !== ctlFn('all', sl.id)));
      const pos = `top:${(y / H * 100).toFixed(2)}%;${side === 'l' ? 'left:0' : 'right:0'}`;
      labels += sl.fixed
        ? `<div class="clab fixed ${side}" style="${pos}" data-slot="${sl.id}"><b>${esc(sl.name)}</b><span>${esc(sl.fixed)}</span></div>`
        : `<button class="f clab ${side}${mine ? ' mine' : ''}${fn === 'none' ? ' off' : ''}" style="${pos}" data-key="ctl:${sl.id}" data-act="ctlslot" data-slot="${sl.id}" data-help="ov"><b>${esc(sl.name)}</b><span>${esc(CTL_FNS[fn] || fn)}${mine && o.ctx !== 'all' ? ' · this screen' : ''}</span></button>`;
    }));
    const pad = `<path class="cbody" d="M380 70 Q500 58 620 70 Q690 80 712 150 L760 400 Q772 470 712 476 Q668 480 628 410 L600 372 L400 372 L372 410 Q332 480 288 476 Q228 470 240 400 L288 150 Q310 80 380 70 Z"/>
      <rect class="cpad" x="455" y="140" width="90" height="70" rx="10"/>
      <rect class="cbtn" x="352" y="80" width="40" height="18" rx="6"/><rect class="cbtn" x="608" y="80" width="40" height="18" rx="6"/>
      <rect class="cbtn" x="350" y="116" width="44" height="14" rx="5"/><rect class="cbtn" x="606" y="116" width="44" height="14" rx="5"/>
      <path class="cbtn" d="M362 214h20v14h14v20h-14v14h-20v-14h-14v-20h14z"/>
      <circle class="cbtn" cx="446" cy="322" r="28"/><circle class="cbtn" cx="554" cy="322" r="28"/>
      <circle class="cbtn" cx="630" cy="196" r="13"/><circle class="cbtn" cx="666" cy="234" r="13"/><circle class="cbtn" cx="630" cy="272" r="13"/><circle class="cbtn" cx="594" cy="234" r="13"/>
      <text x="630" y="201" class="ct">△</text><text x="666" y="239" class="ct">○</text><text x="630" y="277" class="ct">✕</text><text x="594" y="239" class="ct">□</text>
      <rect class="cbtn" x="422" y="160" width="20" height="10" rx="4"/><rect class="cbtn" x="558" y="160" width="20" height="10" rx="4"/>`;
    const padG = `<g transform="translate(${OX} 0)">${pad}</g>`;
    const tabs = CTL_CTXS.map(([id, name]) => `<button class="f ctab${id === o.ctx ? ' on' : ''}" data-key="ctlctx:${id}" data-act="ctlctx" data-ctx="${id}" data-help="ov">${esc(name)}</button>`).join('');
    box.innerHTML = `<div class="ov ctl"><h2>Controller <small class="cname">Layout: ${esc(ctlName())}</small></h2>
      <div class="ctabs">${tabs}</div>
      <div class="cmap"><svg viewBox="0 0 ${W} ${H}" aria-hidden="true">${padG}${lines}</svg>${labels}</div>
      <p class="guidelast" id="guideLast">Press any button to find it · ✕ on a job to change it · amber = your choice</p>
      <div class="cfoot"><button class="f" data-key="ctl:reset" data-act="ctlreset" data-help="ov">Reset ${esc(CTL_CTXS.find(c => c[0] === o.ctx)[1].toLowerCase())}</button>
      <button class="f primary" data-key="ctl:layouts" data-act="ctllayouts" data-help="ov">Layouts…</button>
      <button class="f" data-key="ctl:resetall" data-act="ctlresetall" data-help="ov">Reset everything</button>
      <button class="f" data-key="ctl:done" data-act="ctldone" data-help="ov">Done</button></div></div>`;
    const want = o.focusSlot ? box.querySelector(`[data-key="ctl:${o.focusSlot}"]`) : null;
    focus(want || box.querySelector('.ctab.on'));
    o.focusSlot = null;
  }
  function ctlLight(slot) {
    const box = $('overlay'); if (!box) return;
    box.querySelectorAll('.lit').forEach(e => e.classList.remove('lit'));
    box.querySelectorAll(`[data-slot="${slot}"]`).forEach(e => e.classList.add('lit'));
  }
  function ctlPick(slot) {
    const o = overlay; const ctx = o.ctx; const sl = CTL_SLOTS.find(x => x.id === slot);
    const cur = ctlFn(ctx, slot);
    const ctxName = CTL_CTXS.find(c => c[0] === ctx)[1];
    const back = o.back;
    const list = (sl.hold ? CTL_HOLD_FNS : CTL_TAP_FNS).map(fn => ({ label: CTL_FNS[fn], key: fn, on: fn === cur,
      keep: true, run: () => { (ctlUser[ctx] = ctlUser[ctx] || {})[slot] = fn; ctlSave(); if (!/ \(changed\)$/.test(ctlName())) ctlSetName(ctlName() + ' (changed)');
        overlay = null; controlsScreen(ctx, slot, back); } }));
    openMenu(`${sl.name} — ${ctxName}`, [{ items: list }], { list: true,
      text: ctx === 'all' ? 'What this button does on every screen (a screen can still have its own).' : `What this button does on the ${ctxName.toLowerCase()} only.`,
      onClose: () => { overlay = { kind: 'ctl', ctx: ctx, back: back, opts: {}, items: [], focusSlot: slot }; paintOverlay(); } });
  }

  function ctlLayouts() {
    const o = overlay; const ctx = o.ctx, back = o.back;
    const reopen = () => { overlay = null; controlsScreen(ctx, 'layouts', back); const b = document.querySelector('[data-key="ctl:layouts"]'); if (b) focus(b); };
    const saved = ctlSaved(); const cur = ctlName();
    const groups = [
      { label: 'Ready-made', items: CTL_PRESETS.map(p => ({ label: p.name, sub: p.sub, key: 'p:' + p.id, on: cur === p.name, keep: true,
        run: () => { ctlApply(p.map, p.name); toast(`Layout: ${p.name}.`); reopen(); } })) },
      { label: 'Yours', items: Object.keys(saved).sort().map(n => ({ label: n, key: 's:' + n, on: cur === n, keep: true,
        run: () => { ctlApply(saved[n], n); toast(`Layout: ${n}.`); reopen(); } })).concat([{ label: 'Save this layout as…', key: 'saveas', keep: true,
        run: () => { overlay = null; openKeyboard('Name this button layout', cur.replace(/ \(changed\)$/, '') === 'Standard' ? 'My buttons' : cur.replace(/ \(changed\)$/, ''), (name) => {
          const all = ctlSaved(); all[name] = ctlUser; try { localStorage.setItem(CTL_SAVED_KEY, JSON.stringify(all)); } catch (_) {}
          ctlSetName(name); toast(`Saved the layout "${name}".`); reopen(); }); overlay.opts = { onClose: reopen }; } }]) },
      { label: 'Delete one of yours', items: Object.keys(saved).sort().map(n => ({ label: 'Delete ' + n, key: 'd:' + n, danger: true, keep: true,
        run: () => { const all = ctlSaved(); delete all[n]; try { localStorage.setItem(CTL_SAVED_KEY, JSON.stringify(all)); } catch (_) {} toast(`Deleted "${n}".`); reopen(); } })) }
    ];
    openMenu('Button layouts', groups, { list: true, wide: true, onClose: reopen,
      text: 'Pick one to use it now. Change any button afterwards on the Controller screen; "Save this layout as…" keeps it under a name.' });
  }

  function controllerGuide() { return controlsScreen(); }
  function oldControllerGuide() {
    const v = (() => { try { return window.StudioViewApp ? String(window.StudioViewApp.version()) : ''; } catch (_) { return ''; } })();
    const old = v && parseFloat(v) < 2;
    const lines = [
      ['D-pad / left stick', 'move one at a time'], ['Right stick', 'move fast — the further you push, the faster'],
      ['✕', 'do it: on / off, open, pick'], ['○', 'back · close · put back'], ['△', 'menu for what you are on'],
      ['□', 'insert: a 4-bar block (timeline) · fill a drum lane · copy a letter into a free one · duplicate a note'],
      ['L1 / R1', 'copy / paste: blocks, patterns, notes, the mix'],
      ['LT / RT tap', 'jump: section (timeline) · letter (patterns) · instrument (mixer) · beat (drums) · note (piano roll)'],
      ['Hold LT', 'grab and drag: blocks, notes, hits, letters (drop on another = copy), faders, tempo, sections'],
      ['Hold RT', 'record into this pattern while held — hum or tap (needs a microphone)'],
      ['L3 / R3', 'mute / solo what you are on'], ['Options · Share', 'play / stop · next screen']
    ];
    openMenu('Controller', [{ items: lines.map((x, i) => ({ label: x[0], sub: x[1], key: 'g' + i })) }],
      { list: true, wide: true, text: (old ? 'The TV app needs its update for the right stick, L3 / R3 and holding LT / RT (the install line on the laptop). ' : '') + 'Press any button: it shows here.' });
    overlay.guide = true;
    const p = document.createElement('p'); p.id = 'guideLast'; p.className = 'guidelast'; p.textContent = 'Last button: —';
    $('overlay').querySelector('.ov').appendChild(p);
  }
  const ACTION_NAME = { select: '✕', back: '○', square: '□', triangle: '△', l1: 'L1', r1: 'R1', l2: 'LT tap', r2: 'RT tap', 'hold-l2': 'LT held',
    'release-l2': 'LT let go', 'hold-r2': 'RT held', 'release-r2': 'RT let go', l3: 'L3', r3: 'R3', options: 'Options', share: 'Share',
    playpause: 'Play/pause', up: 'up', down: 'down', left: 'left', right: 'right', 'fast-up': 'right stick up', 'fast-down': 'right stick down',
    'fast-left': 'right stick left', 'fast-right': 'right stick right' };
  function noteGuide(action, info) {
    const el = $('guideLast'); if (!el) return;
    el.textContent = 'Last button: ' + (action === 'raw' ? `unknown button (code ${info.code}${info.info ? ', ' + info.info : ''})` : (ACTION_NAME[action] || action));
  }

  // ── where the song is now, between the host's beat updates (about one a beat) ──
  const clock = { step: 0, at: 0, playing: false };
  function syncClock() {
    const s = S(); const tr = s && s.transport;
    clock.playing = !!(tr && tr.playing);
    if (!clock.playing) return;
    clock.step = (tr.bar || 0) * s.stepsPerBar + (tr.stepInBar || 0);
    clock.at = performance.now();
  }
  function nowStep() {
    const s = S(); if (!s || !clock.playing) return -1;
    const stepMs = 60000 / (s.transport.bpm || 90) / 4;
    return clock.step + Math.min(4, Math.floor((performance.now() - clock.at) / stepMs));
  }
  /** The step of letter v of track t that plays at song step st, or -1 if that letter isn't playing. */
  function playIndex(t, v, st) {
    const s = S(); const spb = s.stepsPerBar; const n = t.bars * spb;
    if (st < 0 || !t.patterns) return -1;
    if (s.transport.mode === 'pattern') return t.live === v ? st % n : -1;
    const total = Math.max(1, s.songBars) * spb; const g = st % total;
    const loc = sectionAtBar(Math.floor(g / spb)); if (!loc) return -1;
    const c = (loc.sec.cells[t.id] || [])[loc.barIn];
    return c === v ? (loc.barIn % t.bars) * spb + (g % spb) : -1;
  }
  let nowSig = '';
  /** Moves the play lines: Arrange, the drum machine's step, the piano roll. Only when the step changes. */
  function paintNow(force) {
    const s = S(); if (!s) return;
    const st = nowStep();
    const sig = st + '|' + s.transport.mode + '|' + (s.revision || '');
    if (sig === nowSig && !force) return;
    nowSig = sig;
    const spb = s.stepsPerBar;
    const ph = $('playhead');
    if (ph) {
      const show = st >= 0 && s.transport.mode === 'song';
      if (ph.hidden !== !show) ph.hidden = !show;
      if (show) {
        const total = Math.max(1, s.songBars) * spb;
        const left = Math.round(((st % total) / spb) * +ph.dataset.px + +ph.dataset.x0) + 'px';
        if (ph.style.left !== left) ph.style.left = left;
      }
    }
    document.querySelectorAll('.step.now').forEach(e => e.classList.remove('now'));
    if (st >= 0) document.querySelectorAll('.drow[data-track]').forEach(row => {
      const t = track(row.dataset.track); if (!t) return;
      const i = playIndex(t, t.edit, st);
      if (i >= 0) { const el = row.querySelector(`.step[data-i="${i}"]`); if (el) el.classList.add('now'); }
    });
    const pp = $('prPlay');
    if (pp) {
      const t = prTrack(); const i = t ? playIndex(t, t.edit, st) : -1;
      if (pp.hidden !== (i < 0)) pp.hidden = i < 0;
      if (i >= 0) {
        const box = pp.parentNode; const gut = prGut(t); const steps = t.bars * spb;
        const left = Math.round(gut + i * (box.clientWidth - gut) / steps) + 'px';
        if (pp.style.left !== left) pp.style.left = left;
      }
    }
  }
  setInterval(() => { if (clock.playing) paintNow(); }, 50);
  function loopBars() { let L = 1; S().tracks.forEach(t => { if (t.kind !== 'audio' && t.bars > L) L = t.bars; }); return L; }
  /** The counter: where you are in the song (or the loop), not a number that climbs forever. */
  function posLabel() {
    const s = S(); const tr = s.transport;
    if (tr.recording) return `● Rec · bar ${(tr.bar || 0) + 1}`;
    if (!tr.playing) return tr.mode === 'song' ? `Song · ${s.songBars} bars` : 'Loop parts';
    if (tr.mode === 'song') {
      const loc = sectionAtBar((tr.bar || 0) % Math.max(1, s.songBars));
      return loc ? `${loc.sec.name} · ${loc.barIn + 1}/${loc.sec.bars} · ${tr.beat + 1}` : String((tr.bar || 0) + 1);
    }
    const L = loopBars();
    return `Loop · ${((tr.bar || 0) % L) + 1}/${L} · ${tr.beat + 1}`;
  }

  const STEP_DIRS = { up: 1, down: 1, left: 1, right: 1 };
  TvInput.on((action, info) => {
    if (action === 'pad-connected') return toast('Controller connected.');
    if (action === 'pad-disconnected') return toast('Controller disconnected — the TV remote still works.', true);
    if (overlay && overlay.kind === 'ctl') {                            // the Controller screen: a button shows where it is
      const slot = { 'hold-l2': 'hold-l2', 'hold-r2': 'hold-r2', l2: 'l2', r2: 'r2', l1: 'l1', r1: 'r1', l3: 'l3', r3: 'r3', square: 'square',
        triangle: 'triangle', options: 'options', share: 'share', select: 'select', back: 'back' }[action] ||
        (/^(up|down|left|right)$/.test(action) ? 'move' : /^fast-/.test(action) ? 'fast' : null);
      if (slot) { ctlLight(slot); const el = $('guideLast'); if (el) el.textContent = 'You pressed: ' + CTL_SLOTS.find(x => x.id === slot).name + (action === 'raw' ? '' : ''); }
      if (action === 'raw') { const el = $('guideLast'); if (el) el.textContent = `Unknown button (code ${(info || {}).code}${(info || {}).info ? ', ' + info.info : ''})`; return; }
      if (slot && slot !== 'move' && slot !== 'fast' && slot !== 'select' && slot !== 'back' && !/^hold-/.test(action)) {
        const el = document.querySelector(`[data-key="ctl:${slot}"]`); if (el) focus(el); return;
      }
      if (/^(hold|release)-/.test(action)) { if (/^hold-/.test(action)) { const el = document.querySelector(`[data-key="ctl:${action}"]`); if (el) focus(el); } return; }
    }
    if (overlay && overlay.guide) noteGuide(action, info || {});
    if (action === 'raw') return;
    if (!(overlay && overlay.kind === 'ctl')) { const t = ctlTranslate(action); if (t === null) return; action = t; }
    if (action === 'release-r2') return recStop();                       // whatever is on screen, letting go stops
    const a = document.activeElement;
    const isF = a && a.classList && a.classList.contains('f');
    const fast = action.indexOf('fast-') === 0 ? action.slice(5) : null;
    if (overlay) {
      if (fast) return fastMove(fast);
      switch (action) {
        case 'up': case 'down': case 'left': case 'right': return move(action);
        case 'select': return activate(isF ? a : null);
        case 'back': return closeOverlay();
        case 'l2': if (overlay.kind === 'osk') return oskKey('bs'); return jumpGroup(-1);
        case 'r2': if (overlay.kind === 'osk') return oskKey(' '); return jumpGroup(1);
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
    if (grab) {                                                         // holding something: the arrows drag it
      if (fast) { for (let k = 0; k < 4; k++) grab.move(fast); return; }
      switch (action) {
        case 'up': case 'down': case 'left': case 'right': return grab.move(action);
        case 'l1': return grab.size && grab.size(-1);
        case 'r1': return grab.size && grab.size(1);
        case 'release-l2': return grab.hold ? grabEnd(true) : undefined;
        case 'select': return grabEnd(true);
        case 'back': return grabEnd(false);
        case 'options': case 'playpause': return cmd('transport.toggle');
      }
      return;
    }
    if (isF && a.dataset.act === 'prgrid' && STEP_DIRS[action]) { if (prMove(action)) return; }
    if (fast) return fastMove(fast);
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
      case 'square': return insert();
      case 'triangle': return context(isF ? a : null);
      case 'l1': return copy();
      case 'r1': return paste();
      case 'l2': return jump(-1);
      case 'r2': return jump(1);
      case 'hold-l2': grabStart(true); if (grab) grab.holdBtn = (btnFor('hold-l2') || 'hold LT').replace('hold ', ''); return;
      case 'shorter': return nudge(-1);
      case 'rectoggle': return recHeld ? recStop() : recStart();
      case 'tup': return transposeHere(1);
      case 'tdown': return transposeHere(-1);
      case 'oup': return transposeHere(12);
      case 'odown': return transposeHere(-12);
      case 'longer': return nudge(1);
      case 'undo': return cmd('project.undo');
      case 'redo': return cmd('project.redo');
      case 'hold-r2': return recStart();
      case 'l3': return muteSolo('mute');
      case 'r3': return muteSolo('solo');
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
      const rc = cv.getBoundingClientRect(); const gut = prGut(t), steps = t.bars * S().stepsPerBar;
      if (e.clientX - rc.left < gut) return;
      pr.s = Math.max(0, Math.min(steps - 1, Math.floor((e.clientX - rc.left - gut) / ((rc.width - gut) / steps))));
      pr.m = pr.lo + Math.floor((rc.bottom - e.clientY) / (rc.height / (pr.rows || 24)));
      el.focus({ preventScroll: true });
    }
    activate(el);
  });
  document.addEventListener('contextmenu', (e) => { const el = e.target.closest('.f'); if (el && !overlay) { e.preventDefault(); el.focus({ preventScroll: true }); context(el); } });
  document.addEventListener('focusout', (e) => { if (e.target && e.target.classList && e.target.classList.contains('prgrid')) setTimeout(drawPiano, 0); });
  document.addEventListener('focusin', (e) => {
    help();
    if (e.target && e.target.classList && e.target.classList.contains('prgrid')) drawPiano();   // the cursor, however focus got here
    if (!layout.one) {                       // the window you're in is "the current screen" for L1/R1, Share, ○
      const w = e.target && e.target.closest && e.target.closest('.win');
      if (w && w.dataset.win !== ws) { ws = w.dataset.win; markCurrent(); }
    }
  });
  document.addEventListener('focusout', (e) => { if (e.target && e.target.classList && e.target.classList.contains('prgrid')) setTimeout(drawPiano, 0); });

  TvClient.on((kind) => { syncClock(); if (kind === 'transport') paintTransport(); else render(); });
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
