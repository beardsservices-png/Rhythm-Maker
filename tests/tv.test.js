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
    r = await post('role=tv&client=tvtest01', { v: 1, type: 'command', requestId: 'r1', command: 'state.get', pad: 'x'.repeat(9000) });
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

    await tv.waitForFunction(() => document.getElementById('conn').textContent === 'Connected' && document.querySelector('.blk'));
    const names = await st.evaluate(() => Project.tracks().map(t => t.name));
    const tvNames = await tv.$$eval('.tname', els => els.map(e => e.textContent));
    ok('TV shows the real tracks', JSON.stringify(names) === JSON.stringify(tvNames), tvNames.slice(0, 4).join(', '));
    ok('TV shows the song name', (await tv.textContent('#projName')).length > 0);

    // ── drum machine with the keyboard (a remote's D-pad + OK arrive the same way) ──
    await tv.keyboard.press('Escape');                                   // back to the tabs
    await tv.focus('[data-ws="drums"]');
    await tv.keyboard.press('Enter');
    await tv.waitForSelector('.step');
    const first = await tv.evaluate(() => { const e = document.activeElement; return e.dataset; });
    ok('opening a tab puts focus in it', first.act === 'mute' || first.act === 'step' || first.act === 'solo', first.key);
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

    ok('no page errors', errors.length === 0, errors.join(' | '));
  } catch (e) {
    fail++; console.log('  FAIL  threw: ' + e.message.split('\n')[0]);
  } finally {
    await browser.close();
    server.kill();
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})();
