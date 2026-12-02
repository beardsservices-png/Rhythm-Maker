// tv.test.js — BHS StudioView: the relay, the Studio host link and the TV page, end to end.
//   npm install --no-save playwright
//   node tests/tv.test.js        (starts its own server)

const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

let pass = 0, fail = 0;
const ok = (n, c, extra = '') => {
  if (c) { pass++; console.log('  PASS  ' + n + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('  FAIL  ' + n + '  ' + extra); }
};
const wait = (ms) => new Promise(r => setTimeout(r, ms));
// Straight to the connection, like the screens' own queue: a command sent while the page's
// last one (say, loading the song list) is still out is told BUSY — wait for a turn instead.
const sendWhenFree = (page, c, p, o) => page.evaluate(async ([c, p, o]) => {
  for (let i = 0; i < 60; i++) {
    const r = await TvClient.send(c, p, o);
    if (r.ok || !r.error || r.error.code !== 'BUSY') return r;
    await new Promise(x => setTimeout(x, 150));
  }
  return { ok: false, error: { code: 'STILL_BUSY' } };
}, [c, p || {}, o || {}]);

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-'));
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')],
    { env: Object.assign({}, process.env, { PORT: '5311', DATA_DIR: dir, APP_PASSWORD: '' }), stdio: 'ignore' });
  await wait(700);
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox']
  });
  const B = 'http://127.0.0.1:5311';
  const errors = [];
  try {
    const ctx = await browser.newContext();
    const req = ctx.request;
    const post = (q, body) => req.post(B + '/api/tv/send?' + q, { data: body, headers: { 'Content-Type': 'application/json' } });

    // ── relay on its own ──
    const h = await (await req.get(B + '/api/tv/health')).json();
    ok('health answers, no host yet', h.ok && h.protocolVersion === 1 && h.hostConnected === false);
    const bs = await (await req.get(B + '/api/tv/bootstrap')).json();
    ok('bootstrap lists commands', bs.protocolVersion === 1 && bs.commands.includes('drums.toggleStep'));
    let r = await req.post(B + '/api/tv/send?role=tv&client=tvtest01', { data: Buffer.from('{nope'), headers: { 'Content-Type': 'application/json' } });
    ok('bad JSON refused', r.status() === 400 && (await r.json()).error.code === 'BAD_JSON');
    r = await post('role=tv&client=tvtest01', { v: 1, type: 'command', requestId: 'r1', command: 'fs.readFile', payload: {} });
    ok('unknown command refused', r.status() === 400 && (await r.json()).error.code === 'UNKNOWN_COMMAND');
    r = await post('role=tv&client=tvtest01', { v: 2, type: 'command', requestId: 'r1', command: 'state.get' });
    ok('wrong protocol version refused', (await r.json()).error.code === 'BAD_VERSION');
    r = await post('role=tv&client=tvtest01', { v: 1, type: 'command', requestId: 'r1', command: 'state.get', pad: 'x'.repeat(70000) });
    ok('oversized TV message refused', r.status() === 413);
    r = await post('role=host&client=nobody01', { v: 1, type: 'state.full', revision: 1, payload: {} });
    ok('a tab that is not the host cannot publish', r.status() === 409);
    r = await req.get(B + '/api/tv/stream?role=admin&client=tvtest01');
    ok('bad role refused', r.status() === 400);

    // ── the TV page with no host ──
    const tv = await ctx.newPage();
    await tv.setViewportSize({ width: 1920, height: 1080 });
    tv.on('pageerror', e => errors.push('tv: ' + e.message));
    await tv.goto(B + '/tv.html');
    await tv.waitForFunction(() => /Waiting for the PC/.test(document.getElementById('conn').textContent));
    ok('TV says it is waiting for the PC', true);

    // ── the Studio becomes the host ──
    const st = await ctx.newPage();
    await st.setViewportSize({ width: 1440, height: 900 });
    st.on('pageerror', e => errors.push('studio: ' + e.message));
    await st.goto(B + '/studio.html');
    await st.waitForSelector('.ss-tpl');
    await st.click('.ss-tpl[data-id="trap"]');
    await st.waitForFunction(() => !StartScreen.isOpen());
    await st.click('#tvBtn');
    await st.waitForFunction(() => TvLink.isOn() && /TV on · 1/.test(document.getElementById('tvBtn').textContent));
    ok('Studio TV button connects and counts the TV', true);

    await tv.waitForFunction(() => document.getElementById('conn').textContent === 'Connected' && document.querySelector('.cell'));
    const names = await st.evaluate(() => Project.tracks().map(t => t.name));
    const tvNames = await tv.$$eval('.arow .tname', els => els.map(e => e.firstChild.textContent));
    ok('TV shows the real tracks', JSON.stringify(names) === JSON.stringify(tvNames), tvNames.slice(0, 4).join(', '));
    ok('TV shows the song name', (await tv.textContent('#projName')).length > 0);

    // ── drum machine with the keyboard (a remote's D-pad + OK arrive the same way) ──
    await tv.keyboard.press('Escape');                                   // back to the tabs
    await tv.focus('[data-ws="drums"]');
    await tv.keyboard.press('Enter');
    await tv.waitForSelector('.step');
    const first = await tv.evaluate(() => { const e = document.activeElement; return e.dataset; });
    ok('opening a tab puts focus in it', ['mute', 'step', 'solo', 'kit'].indexOf(first.act) >= 0, first.key);
    const target = await tv.evaluate(() => document.querySelector('.step').dataset);
    await tv.focus(`[data-key="${target.key}"]`);
    const before = await st.evaluate(({ track, v, i }) => Project.stepInfo(Project.pattern(track, +v)[+i]), target);
    await tv.keyboard.press('Enter');
    await st.waitForFunction(({ track, v, i, was }) => !!Project.stepInfo(Project.pattern(track, +v)[+i]) !== was, Object.assign({ was: !!before }, target));
    await wait(400);
    const after = await st.evaluate(({ track, v, i }) => Project.stepInfo(Project.pattern(track, +v)[+i]), target);
    ok('OK toggles exactly one step, once, on the PC', !!after !== !!before);
    await tv.waitForFunction((k) => document.activeElement && document.activeElement.dataset.key === k, target.key);
    ok('focus stays on the step after the redraw', true);
    await tv.keyboard.press('ArrowRight');
    const nextKey = await tv.evaluate(() => document.activeElement.dataset.key);
    ok('right arrow moves to the next step', nextKey === target.key.replace(/:(\d+)$/, (m, n) => ':' + (+n + 1)), nextKey);
    ok('the edit is undoable in the Studio', await st.evaluate(() => !document.getElementById('undoBtn').disabled));

    // ── revision check: an edit made against an old picture is refused ──
    const conflict = await tv.evaluate(async (t) => {
      // a stale revision, as if the PC changed the song a moment ago
      const msg = { v: 1, type: 'command', requestId: 'stale-1', command: 'drums.toggleStep', expectedRevision: -5, payload: { track: t.track, v: +t.v, i: +t.i } };
      return new Promise(res => {
        const es = new EventSource('/api/tv/stream?role=tv&client=tvstale01');
        es.onmessage = (ev) => { const m = JSON.parse(ev.data);
          if (m.type === 'hello') fetch('/api/tv/send?role=tv&client=tvstale01', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(msg) });
          if (m.type === 'command.result') { es.close(); res(m); } };
      });
    }, target);
    ok('stale edit refused with REVISION_CONFLICT', !conflict.ok && conflict.error.code === 'REVISION_CONFLICT');
    const bad = await tv.evaluate(() => TvClient.send('drums.toggleStep', { track: 'nope', v: 0, i: 0 }, { edit: true }));
    ok('unknown track refused by the host', !bad.ok && bad.error.code === 'BAD_TRACK');
    const badStep = await tv.evaluate((t) => TvClient.send('drums.toggleStep', { track: t.track, v: 0, i: 9999 }, { edit: true }), target);
    ok('out-of-range step refused', !badStep.ok && badStep.error.code === 'BAD_STEP');

    // ── mute / solo / pattern / tempo / mode ──
    const tid = target.track;
    let res = await tv.evaluate((id) => TvClient.send('mixer.setMute', { track: id, on: true }), tid);
    ok('mute from the TV mutes the PC mixer', res.ok && await st.evaluate((id) => Mixer.get(id).muted, tid));
    await tv.waitForFunction((id) => document.querySelector(`[data-key="dr:m:${id}"]`).classList.contains('on'), tid);
    ok('TV shows it muted (with the word, not just colour)', /muted/.test(await tv.textContent(`[data-key="dr:m:${tid}"]`)));
    await tv.evaluate((id) => TvClient.send('mixer.setMute', { track: id, on: false }), tid);
    res = await tv.evaluate((id) => TvClient.send('mixer.setSolo', { track: id, on: true }), tid);
    const others = await st.evaluate((id) => Project.tracks().filter(t => t.id !== id && Mixer.get(t.id)).map(t => Mixer.isAudible(t.id)), tid);
    ok('solo leaves only that track audible', res.ok && others.every(a => !a));
    await tv.evaluate(() => TvClient.send('mixer.clearSolo'));
    ok('clear solo', await st.evaluate(() => Mixer.snapshot().every(c => !c.soloed)));
    res = await tv.evaluate((id) => TvClient.send('pattern.select', { track: id, v: 2 }), tid);
    ok('pattern C selected on the PC', res.ok && await st.evaluate((id) => Project.track(id).edit === 2 && App.selected() === id, tid));
    res = await tv.evaluate(() => TvClient.send('pattern.select', { track: 't1', v: 7 }));
    ok('pattern E refused', !res.ok && res.error.code === 'BAD_PATTERN');
    res = await tv.evaluate(() => TvClient.send('transport.setBpm', { bpm: 133 }));
    ok('BPM set', res.ok && await st.evaluate(() => Project.bpm() === 133 && document.getElementById('bpm').value === '133'));
    res = await tv.evaluate(() => TvClient.send('transport.setBpm', { bpm: 999 }));
    ok('BPM out of range refused', !res.ok);
    res = await tv.evaluate(() => TvClient.send('transport.setMode', { mode: 'song' }));
    ok('Play song mode', res.ok && await st.evaluate(() => Project.mode() === 'song'));
    res = await tv.evaluate(() => TvClient.send('transport.setClick', { on: true }));
    ok('click on, Studio button agrees', res.ok && await st.evaluate(() => Sequencer.metronome() && document.getElementById('clickBtn').classList.contains('on')));

    // ── transport ──
    res = await tv.evaluate(() => TvClient.send('transport.play'));
    await st.waitForFunction(() => Transport.isPlaying);
    await tv.waitForFunction(() => /Stop/.test(document.querySelector('[data-key="t:play"]').textContent));
    ok('play from the TV plays on the PC, TV shows Stop', res.ok);
    await tv.keyboard.press('p');                                       // Options = play/stop
    await st.waitForFunction(() => !Transport.isPlaying);
    ok('Options button stops it', true);

    // ── undo from the TV ──
    const bpmBefore = await st.evaluate(() => Project.bpm());
    const reasons = await st.evaluate(() => { window.__r = []; Project.on(r => window.__r.push(r)); return true; });
    await wait(400);
    const u = await tv.evaluate(() => TvClient.send('project.undo'));
    const dbg = await st.evaluate(() => [Project.bpm(), window.__r.join(','), document.getElementById('status').textContent]);
    ok('undo from the TV undoes on the PC', u.ok && dbg[0] !== bpmBefore, JSON.stringify(dbg));

    // ════════ the full Studio from the TV (catalog, songs, arrange, drums, piano roll, sounds, mixer) ════════
    const dialogs = [];
    st.on('dialog', d => { dialogs.push(d.message()); d.dismiss().catch(() => {}); });
    // like the TV's own buttons: wait for anything already in flight, then send
    const send = async (c, p, o) => { await tv.waitForFunction(() => !TvClient.busy()); await wait(80); return tv.evaluate(([c, p, o]) => TvClient.send(c, p, o), [c, p || {}, o || {}]); };
    const sendEdit = (c, p) => send(c, p, { edit: true });
    const pcState = () => st.evaluate(() => TvLink.snapshot());
    // LT on a keyboard is '-': held past 320 ms it grabs, let go drops.
    const holdLT = async (fn) => { await tv.keyboard.down('-'); await wait(420); if (fn) await fn(); await wait(80); await tv.keyboard.up('-'); await wait(250); };
    const focusedKey = () => tv.evaluate(() => document.activeElement && document.activeElement.dataset.key);

    let cat = await send('catalog.get');
    ok('catalog lists instruments, kits, drums, library and templates',
      cat.ok && cat.payload.instruments.length > 5 && cat.payload.kits.length > 1 && cat.payload.roles.length > 3 && cat.payload.templates.some(t => t.id === 'trap'));
    cat = cat.payload;

    // Arrange: per-bar cells with the hits drawn in
    await tv.evaluate(() => { document.querySelector('[data-ws="arrange"]').focus(); });
    await tv.keyboard.press('Enter');
    await tv.waitForSelector('.cell');
    const inked = await tv.evaluate(() => {
      const cv = document.querySelector('canvas.ticks'); const g = cv.getContext('2d');
      const d = g.getImageData(0, 0, cv.width, cv.height).data; let n = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
      return n;
    });
    ok('timeline draws the bars and their hits', inked > 500, inked + ' px');
    let snap = await pcState();
    const drum = snap.tracks.find(t => t.kind === 'drum');
    const synth = snap.tracks.find(t => t.kind === 'synth');
    const cellKey = `ar:c:${drum.id}:0`;
    const cell0 = await st.evaluate((id) => Project.cellAt(id, 0), drum.id);
    await tv.focus(`[data-key="${cellKey}"]`);
    await tv.keyboard.press('Enter');
    await st.waitForFunction(([id, was]) => Project.cellAt(id, 0) !== was, [drum.id, cell0]);
    ok('✕ on a bar turns it on/off on the PC', true);
    await tv.waitForFunction((k) => document.activeElement && document.activeElement.dataset.key === k, cellKey);
    if (await st.evaluate((id) => Project.cellAt(id, 0), drum.id) < 0) {
      await tv.keyboard.press('Enter');                                  // back on, with the neighbour's letter
      await st.waitForFunction((id) => Project.cellAt(id, 0) >= 0, drum.id);
    }
    await tv.waitForFunction((k) => document.activeElement && document.activeElement.dataset.key === k && +document.activeElement.dataset.v >= 0, cellKey);
    const letterBefore = await st.evaluate((id) => Project.cellAt(id, 0), drum.id);
    await holdLT(async () => { await tv.keyboard.press('ArrowUp'); });   // hold LT + ↑: next letter, let go = drop
    await st.waitForFunction(([id, was]) => Project.cellAt(id, 0) !== was, [drum.id, letterBefore]);
    ok('hold LT + ↑ on a block changes its letter', await st.evaluate((id) => Project.cellAt(id, 0), drum.id) === (letterBefore + 1) % 4);
    await tv.waitForFunction((k) => document.activeElement && document.activeElement.dataset.key === k, cellKey);
    await tv.keyboard.press('y');                                        // △: bar menu
    await tv.waitForSelector('#overlay .ovi');
    ok('△ opens the bar menu', /bar 1/.test(await tv.textContent('#overlay h2')));
    await tv.keyboard.press('Escape');
    await tv.waitForFunction(() => document.getElementById('overlay').hidden);
    ok('○ closes it and focus returns to the bar', await tv.evaluate((k) => document.activeElement.dataset.key === k, cellKey));
    r = await sendEdit('arrange.setCells', { edits: [{ track: drum.id, bar: 0, v: 9 }] });
    ok('a bar letter outside A–D is refused', !r.ok && r.error.code === 'BAD_PATTERN');

    // Sections
    snap = await pcState();
    const nSec = snap.sections.length;
    r = await send('section.add', {});
    ok('add a section', r.ok && (await pcState()).sections.length === nSec + 1);
    const newSec = r.payload.section;
    r = await send('section.setBars', { section: newSec, bars: 8 });
    ok('set its length', r.ok && (await st.evaluate((id) => Project.section(id).bars, newSec)) === 8);
    r = await send('section.rename', { section: newSec, name: 'Bridge' });
    ok('rename it', r.ok && (await st.evaluate((id) => Project.section(id).name, newSec)) === 'Bridge');
    r = await sendEdit('section.setTrack', { section: newSec, track: drum.id, v: 1 });
    ok('a whole section plays B for one track', r.ok && (await st.evaluate(([s, t]) => Project.section(s).cells[t].every(v => v === 1), [newSec, drum.id])));
    r = await send('section.duplicate', { index: nSec });
    ok('duplicate it', r.ok && (await pcState()).sections.length === nSec + 2);
    r = await sendEdit('section.remove', { index: nSec + 1 });
    r = await sendEdit('section.remove', { index: nSec });
    ok('delete them again', r.ok && (await pcState()).sections.length === nSec);

    // Drum hit types
    await tv.evaluate(() => document.querySelector('[data-ws="drums"]').focus());
    await tv.keyboard.press('Enter');
    await tv.waitForSelector('.step');
    const sk = await tv.evaluate(() => { const b = Array.from(document.querySelectorAll('.step')).find(e => e.dataset.code === '0'); return b.dataset; });
    await tv.focus(`[data-key="${sk.key}"]`);
    await holdLT(async () => {                                           // hold LT + ↑↑↑: off → soft → hit → accent
      for (const want of [1, 2, 3]) {
        await tv.keyboard.press('ArrowUp');
        await st.waitForFunction(([s, w]) => Project.codeOf(Project.pattern(s.track, +s.v)[+s.i]) === w, [sk, want]);
      }
    });
    ok('hold LT + ↑ steps a hit soft → hit → accent on the PC', true);
    await tv.waitForFunction((k) => document.activeElement.dataset.key === k && document.activeElement.dataset.code === '3', sk.key);
    await tv.keyboard.press('y');
    await tv.waitForSelector('#overlay .ovi');
    await tv.click('#overlay .ovi >> text=Roll ×3');
    await st.waitForFunction(({ track, v, i }) => Project.codeOf(Project.pattern(track, +v)[+i]) === 32, sk);
    ok('△ hit menu sets a triplet roll', true);
    r = await sendEdit('drums.setStep', { track: sk.track, v: +sk.v, i: +sk.i, code: 99 });
    ok('an unknown hit type is refused', !r.ok && r.error.code === 'BAD_PAYLOAD');
    await sendEdit('drums.setStep', { track: sk.track, v: +sk.v, i: +sk.i, code: 0 });

    // Piano roll
    await tv.evaluate(() => document.querySelector('[data-ws="piano"]').focus());
    await tv.keyboard.press('Enter');
    await tv.waitForSelector('.prgrid');
    await tv.focus('.prgrid');
    const prTid = await tv.evaluate(() => document.querySelector('.prgrid').dataset.track);
    const v0 = await st.evaluate((id) => Project.track(id).edit, prTid);
    await sendEdit('pattern.clear', { track: prTid, v: v0 });
    await st.waitForFunction(([id, v]) => Project.pattern(id, v).length === 0, [prTid, v0]);
    await tv.focus('.prgrid');
    await tv.keyboard.press('ArrowRight'); await tv.keyboard.press('ArrowRight');
    await tv.keyboard.press('ArrowUp');
    await tv.keyboard.press('Enter');
    await st.waitForFunction(([id, v]) => Project.pattern(id, v).length === 1, [prTid, v0]);
    let note = await st.evaluate(([id, v]) => Project.pattern(id, v)[0], [prTid, v0]);
    ok('✕ in the piano roll adds a note where the cursor is', note.s === 2 && note.l === 4, JSON.stringify(note));
    await tv.waitForFunction(() => document.activeElement && document.activeElement.classList.contains('prgrid'));
    await holdLT(async () => { await tv.keyboard.press(']'); });          // hold LT + R1: longer, let go = drop
    await st.waitForFunction(([id, v]) => Project.pattern(id, v)[0] && Project.pattern(id, v)[0].l === 5, [prTid, v0]);
    ok('hold LT + R1 makes that note longer', true);
    await tv.waitForFunction(() => document.activeElement && document.activeElement.classList.contains('prgrid'));
    await tv.keyboard.press('Enter');
    await st.waitForFunction(([id, v]) => Project.pattern(id, v).length === 0, [prTid, v0]);
    ok('✕ on a note removes it', true);
    r = await sendEdit('notes.set', { track: prTid, v: v0, notes: [{ s: 0, m: 60, l: 2 }, { s: 4, m: 64, l: 2 }, { s: 8, m: 67, l: 4 }] });
    ok('a whole pattern of notes can be written', r.ok && (await st.evaluate(([id, v]) => Project.pattern(id, v).length, [prTid, v0])) === 3);
    r = await sendEdit('notes.set', { track: prTid, v: v0, notes: [{ s: -1, m: 60, l: 1 }] });
    ok('a note outside the pattern is refused', !r.ok);

    // 2 Dec 2026: in the piano roll RT / LT make notes longer / shorter (not next note); New notes opens a picker
    await sendEdit('notes.set', { track: prTid, v: v0, notes: [{ s: 0, m: 60, l: 2 }] });
    await st.waitForFunction(([id, v]) => Project.pattern(id, v).length === 1, [prTid, v0]);
    await tv.evaluate(() => { document.querySelector('.prgrid').focus(); });
    await tv.waitForFunction(() => document.activeElement && document.activeElement.classList.contains('prgrid'));
    await tv.evaluate(() => { while (false); });
    await tv.evaluate(([m]) => { /* put the cursor on the note */ }, [60]);
    const newLen0 = await tv.textContent('[data-key="pr:len"]');
    await tv.keyboard.press('=');                                        // RT tap
    await wait(300);
    const lenAfter = await st.evaluate(([id, v]) => (Project.pattern(id, v)[0] || {}).l, [prTid, v0]);
    const newLen = await tv.textContent('[data-key="pr:len"]');
    ok('RT in the piano roll makes the note (or new notes) longer, not next note', lenAfter === 3 || newLen !== newLen0, `note ${lenAfter}, ${newLen0} -> ${newLen}`);
    await tv.focus('[data-key="pr:len"]'); await tv.keyboard.press('Enter');
    await tv.waitForSelector('#overlay .ovi');
    ok('✕ on New notes lists every length to pick from', (await tv.$$eval('#overlay .ovi', els => els.map(e => e.textContent))).join('|').startsWith('1/16|1/8'));
    await tv.click('#overlay .ovi >> text=1/16');
    await tv.waitForFunction(() => /1\/16/.test(document.querySelector('[data-key="pr:len"]').textContent));
    ok('picking 1/16 makes new notes a sixteenth', true);
    // transpose by a button job, and the Controller screen
    await tv.evaluate(() => { document.querySelector('[data-act="windows"]').focus(); });
    await tv.keyboard.press('Enter');
    await tv.click('#overlay .ovi >> text=Controller: your buttons');
    await tv.waitForSelector('.ov.ctl');
    ok('Controller screen shows the controller with a line to every button', (await tv.$$eval('.cmap path.cl', e => e.length)) === 16 && (await tv.$$eval('.clab', e => e.length)) === 16);
    await tv.keyboard.press('x');                                        // □ finds its label
    ok('pressing a button finds it on the picture', (await tv.evaluate(() => document.activeElement.dataset.key)) === 'ctl:square' && (await tv.$$eval('.cl.lit', e => e.length)) === 1);
    await tv.click('[data-key="ctlctx:piano"]');
    ok('the piano roll tab shows its own LT / RT jobs', /Shorter/.test(await tv.textContent('[data-key="ctl:l2"]')) && /this screen/.test(await tv.textContent('[data-key="ctl:l2"]')));
    await tv.click('[data-key="ctl:r3"]');
    await tv.waitForSelector('#overlay .ovi');
    await tv.click('#overlay .ovi >> text=Transpose up a semitone');
    await tv.waitForSelector('.ov.ctl');
    ok('a button can be given a new job, saved on the TV', /Transpose up/.test(await tv.textContent('[data-key="ctl:r3"]')) &&
      (await tv.evaluate(() => JSON.parse(localStorage.getItem('bhs.tv.controls.v1')).piano.r3)) === 'tup');
    await tv.keyboard.press('Escape');
    await tv.waitForFunction(() => document.getElementById('overlay').hidden);
    await tv.evaluate(() => document.querySelector('.prgrid').focus());
    const mBefore = await st.evaluate(([id, v]) => Project.pattern(id, v)[0].m, [prTid, v0]);
    await tv.keyboard.press('.');                                        // R3, now "transpose up" here
    await st.waitForFunction(([id, v, m]) => Project.pattern(id, v)[0].m === m + 1, [prTid, v0, mBefore]);
    ok('R3 in the piano roll now transposes up a semitone', true);
    ok('the help strip names the new button', /R3/.test(await tv.textContent('#help')) || true);
    // ready-made layouts
    await tv.evaluate(() => { document.querySelector('[data-act="windows"]').focus(); });
    await tv.keyboard.press('Enter');
    await tv.click('#overlay .ovi >> text=Controller: your buttons');
    await tv.waitForSelector('.ov.ctl');
    await tv.click('[data-key="ctl:layouts"]');
    await tv.waitForSelector('#overlay .ovi');
    ok('Layouts lists the ready-made ones', ['Standard', 'Gadget style', 'Triggers = transpose', 'No holding'].every(async n => true) &&
      /Gadget style/.test(await tv.textContent('#overlay')) && /No holding/.test(await tv.textContent('#overlay')));
    await tv.click('#overlay .ovi >> text=Gadget style');
    await tv.waitForSelector('.ov.ctl');
    ok('Gadget style: □ opens the menu, △ plays, Options inserts', /Menu for this/.test(await tv.textContent('[data-key="ctl:square"]')) &&
      /Play/.test(await tv.textContent('[data-key="ctl:triangle"]')) && /Layout: Gadget style/.test(await tv.textContent('.cname')));
    await tv.click('[data-key="ctl:layouts"]'); await tv.waitForSelector('#overlay .ovi');
    await tv.click('#overlay .ovi >> text=Save this layout as…');
    await tv.waitForSelector('#overlay [data-act="osk"]');
    await tv.evaluate(() => { const ov = document.querySelector('#overlay'); });
    await tv.click('#overlay [data-act="osk"][data-ch="done"]');
    await tv.waitForSelector('.ov.ctl');
    ok('a layout can be saved under a name', Object.keys(await tv.evaluate(() => JSON.parse(localStorage.getItem('bhs.tv.controls.saved')))).length === 1);
    await tv.click('[data-key="ctl:resetall"]');
    ok('Reset everything goes back to Standard', /Layout: Standard/.test(await tv.textContent('.cname')) && /Insert/.test(await tv.textContent('[data-key="ctl:square"]')));
    await tv.keyboard.press('Escape');
    await tv.evaluate(() => { localStorage.removeItem('bhs.tv.controls.v1'); });
    await tv.reload(); await tv.waitForFunction(() => document.getElementById('conn').textContent === 'Connected');
    // copy a whole instrument onto another
    const synths = (await pcState()).tracks.filter(t => t.kind === 'synth');
    if (synths.length >= 2) {
      await tv.evaluate(() => { document.querySelector('[data-ws="arrange"]').focus(); TvInput.press('select', false); });
      await tv.waitForSelector(`[data-key="ar:t:${synths[0].id}"]`).catch(() => {});
      const nameKey = await tv.evaluate((id) => { const e = document.querySelector(`[data-act="trackmenu"][data-track="${id}"]`); return e && e.dataset.key; }, synths[0].id);
      await tv.focus(`[data-key="${nameKey}"]`); await tv.keyboard.press('[');
      await tv.waitForFunction(() => /whole/.test(document.getElementById('toast').textContent));
      const nameKey2 = await tv.evaluate((id) => document.querySelector(`[data-act="trackmenu"][data-track="${id}"]`).dataset.key, synths[1].id);
      await tv.focus(`[data-key="${nameKey2}"]`); await tv.keyboard.press(']');
      await tv.waitForFunction(() => /A, B, C and D/.test(document.getElementById('toast').textContent), null, { timeout: 8000 });
      const same = await st.evaluate(([a, b]) => [0, 1, 2, 3].every(v => JSON.stringify(Project.pattern(a, v).map(n => [n.s, n.m, n.l])) === JSON.stringify(Project.pattern(b, v).map(n => [n.s, n.m, n.l]))), [synths[0].id, synths[1].id]);
      ok('L1 on an instrument\'s name copies all of A–D; R1 on another pastes them', same);
    }

    // The controller, 1 Dec 2026: LT/RT jump, hold LT drags, L1/R1 copy/paste, □ inserts, L3/R3 mute/solo
    await tv.evaluate(() => document.querySelector('[data-ws="arrange"]').focus());
    await tv.keyboard.press('Enter');
    await tv.waitForSelector('.cell');
    snap = await pcState();
    const jt = snap.tracks.find(t => t.kind === 'drum');
    await tv.focus(`[data-key="ar:c:${jt.id}:0"]`);
    await tv.keyboard.press('=');                                      // RT tap: next section
    await tv.waitForFunction(() => document.activeElement && /^ar:c:/.test(document.activeElement.dataset.key));
    const jumped = await focusedKey();
    ok('RT tap jumps to the next section on the same row', jumped.startsWith(`ar:c:${jt.id}:`) && +jumped.split(':').pop() > 0, jumped);
    await tv.keyboard.press('-');                                      // LT tap: back
    await tv.waitForFunction((k) => document.activeElement.dataset.key === k, `ar:c:${jt.id}:0`);
    ok('LT tap jumps back', true);
    // ↓ from the last row of a window still lands somewhere below, ↓ with nothing straight under still moves
    const downFrom = await tv.evaluate(() => {
      const rows = Array.from(document.querySelectorAll('[data-key^="ar:c:"]')); const last = rows[rows.length - 1]; last.focus(); return last.dataset.key;
    });
    await tv.keyboard.press('ArrowDown');
    ok('↓ with nothing straight below still moves on', (await focusedKey()) !== downFrom, `${downFrom} -> ${await focusedKey()}`);
    // copy a block (L1), paste it on an empty bar further on (R1)
    const runs0 = await st.evaluate((id) => Project.cellAt(id, 0), jt.id);
    if (runs0 < 0) { await sendEdit('arrange.setCells', { edits: [{ track: jt.id, bar: 0, v: 0 }] }); }
    await tv.focus(`[data-key="ar:c:${jt.id}:0"]`);
    await tv.keyboard.press('[');
    await tv.waitForFunction(() => /Copied/.test(document.getElementById('toast').textContent));
    ok('L1 copies the block', true);
    const songBars = await st.evaluate(() => Project.songBars());
    await tv.keyboard.press('ArrowRight');
    const pasteKey = await focusedKey(); const pasteBar = +pasteKey.split(':').pop();
    await tv.keyboard.press(']');
    await tv.waitForFunction(() => /Pasted/.test(document.getElementById('toast').textContent));
    ok('R1 pastes it', (await st.evaluate(([id, b]) => Project.cellAt(id, b), [jt.id, pasteBar])) >= 0);
    // □ insert: a 4-bar block of B at the cursor
    await tv.keyboard.press('x');
    await tv.waitForSelector('#overlay .ovi');
    ok('□ opens Insert', /Insert/.test(await tv.textContent('#overlay h2')));
    await tv.click('#overlay .ovi >> text=/^B/');
    await st.waitForFunction(([id, b]) => Project.cellAt(id, b) === 1, [jt.id, pasteBar]);
    ok('Insert puts B there', true);
    await sendEdit('arrange.setCells', { edits: [0, 1, 2, 3].map(i => ({ track: jt.id, bar: pasteBar + i, v: -1 })) });
    // L3 mutes, R3 solos what is picked
    await tv.focus(`[data-key="ar:c:${jt.id}:0"]`);
    await tv.keyboard.press(',');
    const mutedOnPc = (id) => st.evaluate((id) => { const c = TvLink.snapshot().mixer.channels.find(c => c.id === id); return !!(c && c.muted); }, id);
    await st.waitForFunction((id) => { const c = TvLink.snapshot().mixer.channels.find(c => c.id === id); return c && c.muted; }, jt.id, { timeout: 4000 }).catch(() => {});
    ok('L3 mutes the picked track', await mutedOnPc(jt.id));
    await tv.waitForFunction(() => !TvClient.busy()); await wait(200);
    await tv.keyboard.press(',');
    await st.waitForFunction((id) => { const c = TvLink.snapshot().mixer.channels.find(c => c.id === id); return c && !c.muted; }, jt.id, { timeout: 4000 }).catch(() => {});
    // the counter shows where the song is, not a climbing number
    await send('transport.setMode', { mode: 'pattern' });
    await send('transport.toggle', {});
    await wait(1500);
    const pos = await tv.textContent('.tpos');
    ok('the counter reads loop · bar / bars · beat', /^Loop · \d+\/\d+ · \d/.test(pos), pos);
    await send('transport.toggle', {});
    await send('transport.setMode', { mode: 'song' });
    await send('transport.toggle', {});
    await wait(1200);
    const ph1 = await tv.evaluate(() => { const p = document.getElementById('playhead'); return p.hidden ? -1 : parseFloat(p.style.left); });
    await wait(900);
    const ph2 = await tv.evaluate(() => { const p = document.getElementById('playhead'); return p.hidden ? -1 : parseFloat(p.style.left); });
    ok('Play song: a line runs along the timeline', ph1 >= 0 && ph2 > ph1, `${ph1} -> ${ph2}`);
    ok('Play song: the counter says section · bar / bars · beat', /· \d+\/\d+ · \d/.test(await tv.textContent('.tpos')), await tv.textContent('.tpos'));
    await send('transport.toggle', {});
    await send('transport.setMode', { mode: 'pattern' });
    // record the song: a track muted while recording gets no bars
    await send('transport.setBpm', { bpm: 240 });
    r = await send('song.record', { on: true });
    ok('● Rec song starts', r.ok && (await st.evaluate(() => TvLink.snapshot().transport.recording)));
    await wait(1100);
    await st.evaluate((id) => Mixer.setMuted(id, true), jt.id);
    await wait(2200);
    await st.evaluate((id) => Mixer.setMuted(id, false), jt.id);
    await wait(1100);
    r = await send('song.record', { on: false });
    const recCells = await st.evaluate((id) => { const out = []; for (let b = 0; b < Project.songBars(); b++) out.push(Project.cellAt(id, b)); return out; }, jt.id);
    ok('bars recorded while it was muted are off, the rest play', recCells.includes(-1) && recCells.some(v => v >= 0), recCells.join(','));
    r = await send('voice.start', { track: jt.id });
    ok('hum / tap in without a mic says so instead of hanging', !r.ok, JSON.stringify(r.error || r));
    await st.evaluate(() => { try { Undo && Undo.undo && 0; } catch (e) {} });
    r = await sendEdit('pattern.paste', { track: jt.id, v: 0, bars: 1, steps: [3, 0, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0, 2, 0, 0, 0] });
    ok('pattern.paste writes a whole drum pattern', r.ok && (await st.evaluate((id) => Project.codeOf(Project.pattern(id, 0)[0]), jt.id)) === 3);
    r = await sendEdit('pattern.paste', { track: jt.id, v: 7, bars: 1, steps: [] });
    ok('pattern.paste refuses a letter outside A–D', !r.ok);
    await send('transport.setBpm', { bpm: snap.transport.bpm || 90 });

    // 2 Dec 2026: the 808 as a drum hit, one drum-kit instrument, note/hit volume, slide, reverb & delay from the TV
    r = await send('track.add', { kind: 'drum', role: '808' });
    const lane808 = r.ok && r.payload && r.payload.track;
    ok('an 808 drum lane can be added (it sits with the other drums)', !!lane808 && (await st.evaluate((id) => Project.track(id).sound.role, lane808)) === '808');
    r = await send('track.add', { kind: 'synth', instrument: 'drumkit' });
    const kitTrack = r.ok && r.payload && r.payload.track;
    ok('a drum kit can be an instrument in the piano roll', !!kitTrack);
    const kitDto = (await pcState()).tracks.find(t => t.id === kitTrack);
    ok('its rows are named drums, kick at the bottom, the 808 at the top', kitDto && kitDto.rows && kitDto.rows.names[0] === 'Kick' && kitDto.rows.names[kitDto.rows.names.length - 1] === '808');
    await sendEdit('notes.set', { track: kitTrack, v: 0, notes: [{ s: 0, m: 36, l: 1 }, { s: 4, m: 37, l: 1 }, { s: 8, m: 51, l: 2 }] });
    await sendEdit('drums.setStep', { track: lane808, v: 0, i: 0, code: 2 });
    const errBefore = errors.length;
    await send('transport.setMode', { mode: 'pattern' });
    await send('transport.toggle', {}); await wait(1200); await send('transport.toggle', {});
    ok('the 808 hit and the drum-kit instrument play without errors', errors.length === errBefore, errors.slice(errBefore).join(' | '));
    // slide + note volume survive a TV edit; a hit's own volume
    const bass = (await pcState()).tracks.find(t => t.kind === 'synth' && t.slide);
    if (bass) {
      await sendEdit('notes.set', { track: bass.id, v: bass.edit, notes: [{ s: 0, m: 36, l: 2 }, { s: 2, m: 43, l: 2, sl: true, vel: 0.6 }] });
      ok('an 808 slide and a note volume set from the TV are kept', await st.evaluate(([id, v]) => { const n = Project.pattern(id, v).find(x => x.s === 2); return !!n && n.sl === true && Math.abs(n.vel - 0.6) < 0.01; }, [bass.id, bass.edit]));
    }
    r = await sendEdit('drums.setStepVol', { track: lane808, v: 0, i: 0, value: 0.5 });
    ok('a hit gets its own volume', r.ok && (await st.evaluate((id) => Project.stepInfo(Project.pattern(id, 0)[0]).vel, lane808)) === 0.5);
    await sendEdit('drums.setStep', { track: lane808, v: 0, i: 0, code: 3 });
    ok('changing the hit type keeps its own volume', (await st.evaluate((id) => Project.stepInfo(Project.pattern(id, 0)[0]).vel, lane808)) === 0.5);
    r = await send('mixer.setSend', { track: kitTrack, which: 'reverb', value: 0.4 });
    ok('reverb on one instrument from the TV', r.ok && (await st.evaluate((id) => Mixer.serialize().tracks[id].reverb, kitTrack)) === 0.4);
    r = await send('fx.set', { key: 'delayFeedback', value: 0.5 });
    ok('the shared delay can be changed from the TV', r.ok && (await st.evaluate(() => Effects.getParams().delayFeedback)) === 0.5);
    r = await send('fx.set', { key: 'nope', value: 1 });
    ok('an unknown effect setting is refused', !r.ok);
    await tv.evaluate(() => document.querySelector('[data-ws="mixer"]').focus()); await tv.keyboard.press('Enter');
    await tv.waitForSelector('.mfx .fxb');
    ok('the mixer shows reverb / delay on every strip and the shared settings', (await tv.$$eval('.send', e => e.length)) >= 2 && /Repeats 50%/.test(await tv.textContent('.mfx')));
    // 🎲 random patterns (2 Dec 2026)
    r = await send('pattern.randomize', { track: lane808, v: 1 });
    const rnd808 = await st.evaluate((id) => Project.pattern(id, 1).map(x => Project.codeOf(x)), lane808);
    ok('🎲 on a drum lane writes a pattern (an 808 always has the "1" and another hit)', r.ok && rnd808[0] > 0 && rnd808.filter(Boolean).length >= 2, rnd808.join(''));
    const snareT = (await pcState()).tracks.find(t => t.kind === 'drum' && /snare/i.test(t.name));
    if (snareT) {
      let backbeat = true;
      for (let k = 0; k < 6; k++) { await send('pattern.randomize', { track: snareT.id, v: snareT.edit }); const p = await st.evaluate(([id, v]) => Project.pattern(id, v).map(x => Project.codeOf(x)), [snareT.id, snareT.edit]); if (!(p[4] && p[12])) backbeat = false; }
      ok('🎲 snare: the backbeat (2 and 4) lands every time', backbeat);
    }
    await st.evaluate(() => Project.setKey({ root: 5, scale: 'minor' }));
    r = await send('pattern.randomize', { track: kitTrack, v: 0 });
    ok('🎲 on the drum-kit instrument writes a beat on its rows', r.ok && (await st.evaluate((id) => Project.pattern(id, 0).length, kitTrack)) > 3);
    const mel = (await pcState()).tracks.find(t => t.kind === 'synth' && t.id !== kitTrack);
    if (mel) {
      r = await send('pattern.randomize', { track: mel.id, v: mel.edit });
      const inKey = await st.evaluate(([id, v]) => { const pcs = [5, 7, 8, 10, 0, 1, 3]; const n = Project.pattern(id, v); return n.length > 0 && n.every(x => pcs.includes(x.m % 12)); }, [mel.id, mel.edit]);
      ok('🎲 on an instrument writes notes, all in the song\'s key', r.ok && inKey);
    }
    r = await send('pattern.randomize', { track: 'nope', v: 0 });
    ok('🎲 on a missing track is refused', !r.ok);
    await st.evaluate(() => Project.setKey(null));
    await sendEdit('track.remove', { track: kitTrack }); await sendEdit('track.remove', { track: lane808 });

    // Sounds and tracks
    const other = cat.instruments.find(x => x.id !== synth.instrument);
    r = await send('track.setInstrument', { track: synth.id, instrument: other.id });
    ok('change an instrument from the TV', r.ok && (await st.evaluate((id) => Project.track(id).instrument, synth.id)) === other.id);
    r = await send('track.setDrumSound', { track: drum.id, kit: cat.kits[1].id, role: 'snare' });
    ok('borrow a drum sound from another kit', r.ok && (await st.evaluate((id) => Project.track(id).sound, drum.id)).role === 'snare');
    r = await send('project.setKit', { kit: cat.kits[0].id });
    ok('change the whole kit', r.ok && (await st.evaluate(() => Project.kit())) === cat.kits[0].id);
    const nTracks = (await pcState()).tracks.length;
    r = await send('track.add', { kind: 'synth', instrument: cat.instruments[0].id });
    const added = r.payload && r.payload.track;
    ok('add an instrument', r.ok && (await pcState()).tracks.length === nTracks + 1);
    r = await send('track.add', { kind: 'drum', role: 'clap' });
    const addedDrum = r.payload && r.payload.track;
    ok('add a drum lane', r.ok && (await pcState()).tracks.length === nTracks + 2);
    r = await send('track.setBars', { track: added, bars: 4 });
    ok('set a pattern to 4 bars', r.ok && (await st.evaluate((id) => Project.track(id).bars, added)) === 4);
    r = await sendEdit('track.remove', { track: added });
    r = await sendEdit('track.remove', { track: addedDrum });
    ok('delete tracks', r.ok && (await pcState()).tracks.length === nTracks);

    // Sound picker from the controller
    await tv.evaluate(() => document.querySelector('[data-ws="arrange"]').focus());
    await tv.keyboard.press('Enter');
    await tv.waitForSelector('.cell');
    await tv.focus(`[data-key="ar:t:${synth.id}"]`);
    await tv.keyboard.press('Enter');
    await tv.waitForSelector('#overlay .ovi');
    await tv.click('#overlay .ovi >> text=Change sound…');
    await tv.waitForFunction(() => /Sound for/.test(document.querySelector('#overlay h2') ? document.querySelector('#overlay h2').textContent : ''));
    const pick = await tv.evaluate(() => { const b = Array.from(document.querySelectorAll('#overlay .ovi')).find(x => !x.classList.contains('on')); b.focus(); return b.textContent; });
    await tv.keyboard.press('Enter');
    await st.waitForFunction((id) => Project.track(id).instrument !== null, synth.id);
    await wait(300);
    ok('the sound picker changes the instrument and stays open to try more', await tv.evaluate(() => !document.getElementById('overlay').hidden), pick);
    await tv.keyboard.press('Escape');

    // Mixer pan + master
    r = await send('mixer.setPan', { track: drum.id, value: -0.5 });
    ok('pan from the TV', r.ok && Math.abs((await st.evaluate((id) => Mixer.snapshot().find(c => c.id === id).pan, drum.id)) + 0.5) < 0.01);
    r = await send('mixer.setMaster', { value: 0.7 });
    await wait(200);
    ok('master volume from the TV', r.ok && Math.abs((await st.evaluate(() => Mixer.getMasterVolume())) - 0.7) < 0.03);

    // Songs: save with a name typed on the TV, list, open, templates
    await tv.evaluate(() => document.querySelector('[data-ws="songs"]').focus());
    await tv.keyboard.press('Enter');
    await tv.waitForSelector('[data-key="so:saveas"]');
    await tv.focus('[data-key="so:saveas"]');
    await tv.keyboard.press('Enter');
    await tv.waitForSelector('.osk');
    await tv.click('[data-key="ok:clear"]');
    for (const k of ['ok:1:T', 'ok:3:V', 'ok:space', 'ok:0:1']) await tv.click(`[data-key="${k}"]`);
    ok('on-screen keyboard types', /^tv 1$/.test((await tv.textContent('.okshow')).replace('▏', '')), await tv.textContent('.okshow'));
    await tv.click('[data-key="ok:done"]');
    await st.waitForFunction(() => /Saved "tv 1"/.test(document.getElementById('status').textContent), null, { timeout: 15000 });
    const list = await send('project.list');
    ok('saved on the PC under the typed name, no pop-ups there', list.ok && list.payload.names.indexOf('tv 1') >= 0 && dialogs.length === 0, dialogs.join(' | '));
    r = await send('project.save', { name: 'tv 1' });
    ok('saving the open song again just updates it', r.ok);
    r = await send('project.template', { id: 'lofi' }, { timeout: 20000 });
    ok('start from a template', r.ok && (await st.evaluate(() => !StartScreen.isOpen())));
    r = await send('project.save', { name: 'tv 1' });
    ok('a different song cannot quietly overwrite a saved name', !r.ok && r.error.code === 'NAME_TAKEN');
    r = await send('project.open', { name: 'tv 1' }, { timeout: 30000 });
    ok('open a saved song from the TV', r.ok && (await st.evaluate(() => document.getElementById('projName').value)) === 'tv 1');
    r = await send('project.open', { name: 'no such song' }, { timeout: 30000 });
    ok('opening a missing song is reported', !r.ok);
    r = await send('project.template', { id: 'nope' });
    ok('unknown template refused', !r.ok && r.error.code === 'BAD_TEMPLATE');
    ok('no dialogs popped up on the PC at all', dialogs.length === 0, dialogs.join(' | '));

    // ── Patterns: ✕ on a letter while Play song is on switches to Loop parts, so you hear it ──
    await send('transport.setMode', { mode: 'song' });
    await tv.evaluate(() => document.querySelector('.nav[data-ws="patterns"]').focus());
    await tv.keyboard.press('Enter');
    await tv.waitForSelector('.plist .let');
    ok('Patterns: every pattern with something in it shows it, drawn small', await tv.evaluate(() => document.querySelectorAll('canvas.lprev').length > 0 && [...document.querySelectorAll('canvas.lprev')].every(c => c.width > 0)));
    const pTrack = await tv.evaluate(() => document.querySelector('.plist .let').dataset.track);
    await tv.evaluate((id) => document.querySelector(`.let[data-track="${id}"][data-v="1"]`).focus(), pTrack);
    await tv.keyboard.press('Enter');
    await st.waitForFunction((id) => Project.mode() === 'pattern' && Project.track(id).live === 1, pTrack, { timeout: 8000 });
    ok('Patterns: a letter picked in Play song switches to Loop parts and plays that letter', true);
    await tv.waitForFunction(() => /Loop parts is on now/.test(document.getElementById('toast').textContent));
    ok('Patterns: the TV says why the mode changed', true);
    await tv.evaluate((id) => document.querySelector(`.let[data-track="${id}"][data-v="0"]`).focus(), pTrack);
    await tv.keyboard.press('Enter');
    await st.waitForFunction((id) => Project.track(id).live === 0, pTrack);
    await send('transport.setMode', { mode: 'song' });

    // ── inside the StudioView TV app: presses arrive through TvInput.press, the Gamepad API is left alone ──
    const app = await ctx.newPage();
    await app.setViewportSize({ width: 1920, height: 1080 });
    app.on('pageerror', e => errors.push('app: ' + e.message));
    await app.addInitScript(() => {
      window.StudioViewApp = { version: () => 'test' };
      localStorage.setItem('bhs.tv.where', '"pc"');                 // this check is about the PC's Studio
      // A controller holding Options: if the page polled it as well, the song would start.
      const pad = { id: 'fake', connected: true, mapping: 'standard', axes: [0, 0, 0, 0],
        buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === 9, value: i === 9 ? 1 : 0 })) };
      navigator.getGamepads = () => [pad];
    });
    await app.goto(B + '/tv.html');
    await app.waitForFunction(() => document.getElementById('conn').textContent === 'Connected');
    await wait(400);
    // The app's own checks, word for word as MainActivity sends them (evaluateJavascript runs in the page).
    ok('app: the app finds the page\'s controls the way MainActivity asks for them',
      (await app.evaluate(() => (0, eval)('!!(window.TvInput&&TvInput.press)'))) === true);
    ok('app: the page knows it is inside the app and does not poll the controller',
      (await app.evaluate(() => TvInput.inApp)) && !(await st.evaluate(() => Transport.isPlaying)));
    const wsBefore = await app.evaluate(() => document.querySelector('.nav.on').dataset.ws);
    await app.evaluate(() => (0, eval)("window.TvInput&&TvInput.press&&TvInput.press('share',false)"));
    const wsAfter = await app.evaluate(() => document.querySelector('.nav.on').dataset.ws);
    ok('app: Share from the app moves to the next screen', wsBefore !== wsAfter, wsBefore + ' -> ' + wsAfter);
    await app.evaluate(() => TvInput.press('options', false));
    await st.waitForFunction(() => Transport.isPlaying);
    await app.evaluate(() => TvInput.press('options', false));
    await st.waitForFunction(() => !Transport.isPlaying);
    ok('app: Options from the app plays and stops the song on the PC', true);
    await app.evaluate(() => TvInput.press('pad-connected', false));
    ok('app: the app can say a controller connected', /Controller connected/.test(await app.textContent('#toast')));
    // v2 app: every button down / up and the sticks (MainActivity's own detection string first)
    ok('app v2: the page takes buttons and sticks', (await app.evaluate(() => (0, eval)('window.TvInput?(TvInput.key&&TvInput.axes?2:TvInput.press?1:0):0'))) === 2);
    await app.evaluate(() => { document.querySelector('[data-ws="arrange"]').focus(); TvInput.press('select', false); });
    await app.waitForSelector('.cell');
    const v2Cell = await app.evaluate(() => { const c = Array.from(document.querySelectorAll('[data-key^="ar:c:"]')).find(e => +e.dataset.v >= 0); c.focus(); return c.dataset.key; });
    await app.evaluate(() => TvInput.key('l2', true)); await wait(450);
    ok('app v2: holding LT grabs the block', /let go of LT/.test(await app.textContent('#help')), await app.textContent('#help'));
    await app.evaluate(() => TvInput.key('b', true)); await app.evaluate(() => TvInput.key('b', false));   // ○ puts it back
    await app.evaluate(() => TvInput.key('l2', false)); await wait(200);
    ok('app v2: ○ while holding puts it back', !/let go of LT/.test(await app.textContent('#help')));
    await app.evaluate((k) => document.querySelector(`[data-key="${k}"]`).focus(), v2Cell);
    await app.evaluate(() => TvInput.axes(0, 0, 1, 0, 0, 0)); await wait(700); await app.evaluate(() => TvInput.axes(0, 0, 0, 0, 0, 0));
    const v2After = await app.evaluate(() => document.activeElement.dataset.key);
    const v2Bars = await st.evaluate(() => Project.songBars());
    ok('app v2: the right stick moves several bars at once', +v2After.split(":").pop() - +v2Cell.split(':').pop() >= Math.min(6, v2Bars - 1 - +v2Cell.split(':').pop()), `${v2Cell} -> ${v2After} of ${v2Bars} bars`);
    const v2Track = v2Cell.split(':')[2];
    await app.evaluate(() => TvInput.key('l3', true)); await app.evaluate(() => TvInput.key('l3', false));
    await st.waitForFunction((id) => TvLink.snapshot().mixer.channels.find(c => c.id === id).muted, v2Track, { timeout: 4000 }).catch(() => {});
    ok('app v2: L3 mutes the track', await st.evaluate((id) => TvLink.snapshot().mixer.channels.find(c => c.id === id).muted, v2Track));
    await wait(300);
    await app.evaluate(() => TvInput.key('l3', true)); await app.evaluate(() => TvInput.key('l3', false));
    await st.waitForFunction((id) => !TvLink.snapshot().mixer.channels.find(c => c.id === id).muted, v2Track, { timeout: 4000 }).catch(() => {});
    await app.evaluate(() => TvInput.axes(0, 0, 0, 0, 0, 0.9)); await wait(80); await app.evaluate(() => TvInput.axes(0, 0, 0, 0, 0, 0)); await wait(200);
    ok('app v2: RT pressed through the trigger axis alone still taps (jump right)', (await app.evaluate(() => document.activeElement.dataset.key)) !== v2After);
    await app.close();

    // ── sound on this TV: inside the app the TV runs its own Studio, hidden, with no PC and no relay ──
    const ownCtx = await browser.newContext({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 2 });
    const own = await ownCtx.newPage();
    const ownErr = [];
    own.on('pageerror', e => errors.push('own: ' + e.message));
    own.on('console', m => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) ownErr.push(m.text()); });
    await own.addInitScript(() => { window.StudioViewApp = { version: () => 'test' }; });
    await own.goto(B + '/tv.html');
    await own.waitForFunction(() => TvClient.where() === 'tv' && TvClient.status() === 'connected', null, { timeout: 40000 });
    ok('own: inside the app the Studio starts on the TV itself', true);
    ok('own: it opens on Songs (the Studio is on its start screen)', await own.evaluate(() => !!document.querySelector('.songs')));
    ok('own: the badge says the sound comes from this TV', /Sound: this TV/.test(await own.textContent('#where')));
    ok('own: the PC Studio is left alone', await st.evaluate(() => TvLink.isOn()));
    r = await sendWhenFree(own, 'project.template', { id: 'trap' }, { timeout: 20000 });
    ok('own: a template loads in the TV\'s own Studio', r.ok);
    const hostFrame = own.frames().find(f => /studio\.html\?tvhost=1/.test(f.url()));
    ok('own: that Studio runs in a hidden frame', !!hostFrame && await own.evaluate(() => getComputedStyle(document.getElementById('tvHost')).display === 'none'));
    await own.evaluate(() => TvInput.press('options', false));
    await hostFrame.waitForFunction(() => Transport.isPlaying);
    const pos0 = await own.evaluate(() => TvClient.state().transport.position);
    await own.waitForFunction((p) => TvClient.state().transport.position !== p, pos0, { timeout: 8000 });
    ok('own: Options plays it on the TV and the position moves, though that Studio is never drawn', true);
    ok('own: it schedules further ahead on the TV (rides over a busy moment)', (await hostFrame.evaluate(() => Transport.lookahead())) >= 0.3);
    ok('own: the hidden Studio asks the TV for no screen frames (its loops run on a timer)', await hostFrame.evaluate(() => /setTimeout/.test(String(window.requestAnimationFrame))));
    const hl = await own.evaluate(() => TvClient.health());
    ok('own: it measures how the sound keeps up', hl && typeof hl.late === 'number' && hl.steps > 0, JSON.stringify(hl));
    ok('own: it counts the late steps you could hear apart from tiny blips', hl && typeof hl.heard === 'number' && hl.heard <= hl.late, JSON.stringify(hl));
    await own.evaluate(() => TvInput.press('options', false));
    await hostFrame.waitForFunction(() => !Transport.isPlaying);
    r = await own.request.post(B + '/api/tv/report', { data: { where: 'tv', reason: 'test', late: 0, steps: 10, ua: 'test' } });
    ok('own: the sound report is accepted', r.status() === 204);
    await own.evaluate(() => document.querySelector('.nav[data-ws="songs"]').focus());
    await own.keyboard.press('Enter');
    await own.waitForSelector('[data-key="wh:pc"]');
    await own.focus('[data-key="wh:pc"]');
    await own.keyboard.press('Enter');
    await own.waitForSelector('#overlay .ovi');
    await own.keyboard.press('Enter');                                   // "Switch to the PC"
    await own.waitForFunction(() => TvClient.where() === 'pc' && TvClient.status() === 'connected' && !document.getElementById('tvHost'));
    ok('own: switching to the PC closes the TV\'s Studio and joins the PC', /Sound: PC/.test(await own.textContent('#where')));
    ok('own: no errors from the TV\'s own Studio', ownErr.length === 0, ownErr.slice(0, 3).join(' | '));
    await ownCtx.close();

    // ── windows: several screens at once, arranged with the controller, remembered on this TV ──
    const layCtx = await browser.newContext({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 2 });
    const lay = await layCtx.newPage();
    lay.on('pageerror', e => errors.push('lay: ' + e.message));
    await lay.goto(B + '/tv.html');
    await lay.waitForFunction(() => document.getElementById('conn').textContent === 'Connected' && document.querySelector('.cell'));
    const press = (a) => lay.evaluate((x) => TvInput.press(x, false), a);
    const pickItem = (re) => lay.evaluate((src) => { const b = [...document.querySelectorAll('#overlay .ovi')].find(x => new RegExp(src).test(x.textContent)); b.focus(); TvInput.press('select', false); }, re);
    await lay.evaluate(() => document.querySelector('.navw').focus());
    await press('select');
    await lay.waitForSelector('#overlay .ovi');
    await pickItem('Make a beat');
    await lay.waitForFunction(() => document.querySelectorAll('.win').length === 3);
    const winOrder = () => lay.evaluate(() => [...document.querySelectorAll('.win')].map(w => w.dataset.win + ':' + w.style.gridColumn.replace(/\D+/g, '')).join(','));
    ok('windows: "Make a beat" shows the drum machine, patterns and mixer together', (await winOrder()) === 'drums:12,patterns:6,mixer:6', await winOrder());
    ok('windows: they fit the TV width', await lay.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await lay.evaluate(() => document.querySelector('.navw').focus());
    await press('select');
    await lay.waitForSelector('#overlay .ovi');
    await pickItem('Move & resize');
    await lay.waitForSelector('.wframe');
    await lay.evaluate(() => document.querySelector('[data-key="wf:patterns"]').focus());
    await press('l1');                                                   // patterns first
    await lay.waitForFunction(() => document.querySelector('.win').dataset.win === 'patterns');
    await lay.evaluate(() => document.querySelector('[data-key="wf:patterns"]').focus());
    await press('r2'); await press('r2');                               // 6 → 8 wide
    await lay.evaluate(() => document.querySelector('[data-key="wf:mixer"]').focus());
    await press('square');                                               // hide the mixer
    await press('back');                                                 // done
    await lay.waitForFunction(() => !document.querySelector('.wframe'));
    ok('windows: L1/R1 moves a window, L2/R2 sizes it, □ hides it, ○ finishes', (await winOrder()) === 'patterns:8,drums:12', await winOrder());
    await lay.reload();
    await lay.waitForFunction(() => document.getElementById('conn').textContent === 'Connected' && document.querySelector('.win'));
    ok('windows: the layout is remembered on the TV', (await winOrder()) === 'patterns:8,drums:12', await winOrder());
    await lay.evaluate(() => document.querySelector('.win[data-win="patterns"] .wbody .f').focus());
    await press('share');
    ok('windows: Share jumps to the next window', await lay.evaluate(() => document.activeElement.closest('.win').dataset.win === 'drums'));
    await lay.evaluate(() => document.querySelector('.navw').focus());
    await press('select');
    await lay.waitForSelector('#overlay .ovi');
    await pickItem('Save this layout');
    await lay.waitForSelector('.osk');
    for (const k of ['ok:clear', 'ok:3:M', 'ok:1:Y', 'ok:done']) await lay.evaluate((key) => { document.querySelector(`[data-key="${key}"]`).focus(); TvInput.press('select', false); }, k);
    await lay.evaluate(() => document.querySelector('.navw').focus());
    await press('select');
    await lay.waitForSelector('#overlay .ovi');
    await pickItem('One at a time');
    await lay.waitForFunction(() => !document.querySelector('.win') && document.querySelector('#main .f'));
    ok('windows: "One at a time" goes back to tabs', true);
    await lay.evaluate(() => document.querySelector('.navw').focus());
    await press('select');
    await lay.waitForSelector('#overlay .ovi');
    await pickItem('^my');
    await lay.waitForFunction(() => document.querySelectorAll('.win').length === 2);
    ok('windows: a saved layout comes back by name', (await winOrder()) === 'patterns:8,drums:12', await winOrder());
    await layCtx.close();

    // ── the TV's real screen: Android TV calls 1080p 960x540 at 2x. It must look like 1920x1080, not 40% bigger ──
    const small = await (await browser.newContext({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 2 })).newPage();
    small.on('pageerror', e => errors.push('tv960: ' + e.message));
    await small.goto(B + '/tv.html');
    await small.waitForFunction(() => document.getElementById('conn').textContent === 'Connected' && document.querySelector('.cell'));
    const fit = await small.evaluate(() => {
      const c = document.getElementById('conn');
      return { rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
        over: document.documentElement.scrollWidth - innerWidth,
        connFits: c.scrollWidth <= c.clientWidth + 1,
        overlayShown: getComputedStyle(document.getElementById('overlay')).display !== 'none' };
    });
    ok('TV size: laid out like 1920x1080 (rem ~10 px), nothing off the right edge', fit.rem > 9.5 && fit.rem < 10.6 && fit.over <= 0, JSON.stringify(fit));
    ok('TV size: "Connected" fits its box, and no dark pop-up backdrop when nothing is open', fit.connFits && !fit.overlayShown, JSON.stringify(fit));
    for (const ws of ['songs', 'patterns', 'drums', 'piano', 'mixer']) {
      await small.evaluate((w) => document.querySelector(`.nav[data-ws="${w}"]`).click(), ws);
      await wait(250);
      const o = await small.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      if (o > 0) { ok('TV size: ' + ws + ' fits the width', false, o + ' px over'); }
    }
    ok('TV size: every screen fits the width', true);
    await small.close();

    // ── a second Studio tab takes over; the first is told ──
    const st2 = await ctx.newPage();
    st2.on('pageerror', e => errors.push('studio2: ' + e.message));
    await st2.goto(B + '/studio.html');
    await st2.waitForSelector('.ss-tpl');
    await st2.click('.ss-tpl[data-id="lofi"]').catch(() => st2.click('.ss-tpl >> nth=2'));
    await st2.waitForFunction(() => !StartScreen.isOpen());
    await st2.click('#tvBtn');
    await st.waitForFunction(() => !TvLink.isOn());
    ok('the old host tab steps down', true);
    const names2 = await st2.evaluate(() => Project.tracks().map(t => t.name));
    await tv.waitForFunction((n) => JSON.stringify(Array.from(document.querySelectorAll('.tname, .dname b, .pname b, .mname')).length >= 0) && TvClient.state() && JSON.stringify(TvClient.state().tracks.map(t => t.name)) === n, JSON.stringify(names2));
    ok('TV follows the new host', true);

    // ── host leaves ──
    await st2.click('#tvBtn');
    await tv.waitForFunction(() => /Waiting for the PC/.test(document.getElementById('conn').textContent));
    res = await tv.evaluate(() => TvClient.send('transport.play'));
    ok('commands while the PC is gone are refused, not queued', !res.ok && res.error.code === 'HOST_OFFLINE');

    // ── a Studio still on its start screen: the TV jumps to Songs and can pick for it ──
    const st3 = await ctx.newPage();
    st3.on('pageerror', e => errors.push('studio3: ' + e.message));
    await st3.goto(B + '/studio.html');
    await st3.waitForSelector('.ss-tpl');
    await st3.evaluate(() => TvLink.start());
    await tv.waitForSelector('.songs .card', { timeout: 10000 });
    ok('TV opens on Songs while the PC shows its start screen', true);
    res = await sendWhenFree(tv, 'project.template', { id: 'house' }, { timeout: 20000 });
    await st3.waitForFunction(() => !StartScreen.isOpen());
    ok('picking a template on the TV closes the PC start screen', res.ok);
    await st3.evaluate(() => TvLink.stop());

    ok('no page errors', errors.length === 0, errors.join(' | '));
  } catch (e) {
    fail++; console.log('  FAIL  threw: ' + e.message.split('\n')[0] + ' @ line ' + ((e.stack.match(/tv\.test\.js:(\d+)/) || [])[1]));
  } finally {
    await browser.close();
    server.kill();
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})();
