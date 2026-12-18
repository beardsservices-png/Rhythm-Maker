// flute-hero.test.js — Flute Hero: the chart maker and judge on their own, the pitch finder on made-up flute
// notes, then the TV page end to end with a pretend phone sending through the server's /api/ear relay.
//   npm install --no-save playwright
//   node tests/flute-hero.test.js        (starts its own server)

const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');

let pass = 0, fail = 0;
const ok = (n, c, extra = '') => { if (c) { pass++; console.log('  PASS  ' + n + (extra ? '  ' + extra : '')); } else { fail++; console.log('  FAIL  ' + n + '  ' + extra); } };
const wait = ms => new Promise(r => setTimeout(r, ms));
const FC = require('../public/js/tv/flute-chart.js');
const FS = require('../public/js/tv/flute-songs.js');
const PD = require('../public/js/practice/pitch-detector.js');

// ── 1. the chart maker ──
{
  console.log('chart maker');
  ok('A440 is A', Math.abs(FC.centsToName(440, 9)) < 0.01);
  ok('A880 is A too (any octave)', Math.abs(FC.centsToName(880, 9)) < 0.01);
  ok('B-flat is 100 cents off A', Math.abs(FC.centsToName(466.16, 9) - 100) < 1);
  ok('nameOf finds D', FC.nameOf(587.33).pc === 2);

  // a pretend project: a two-track right hand (the 16-bar split), a left hand, a drum lane
  const mk = (id, name, kind, notes, bars = 1) => ({ id, name, kind, bars, instrument: kind === 'synth' ? 'real-piano' : undefined, patterns: [notes, [], [], []] });
  const tracks = [
    mk('t1', 'Right hand 1', 'synth', [{ s: 0, m: 72, l: 4 }, { s: 0, m: 76, l: 4 }, { s: 4, m: 74, l: 8 }, { s: 6, m: 79, l: 2 }]),
    mk('t2', 'Right hand 2', 'synth', [{ s: 0, m: 77, l: 16 }]),
    mk('t3', 'Left hand 1', 'synth', [{ s: 0, m: 48, l: 16 }]),
    mk('t4', 'Kick', 'drum', [])
  ];
  const P = { tracks, bars: 2, isKit: () => false, stateAt: (t, b) => ({ v: (t.id === 't2') === (b === 1) ? 0 : -1, phase: 0 }) };
  const parts = FC.parts(P);
  ok('parts: right hand 1 + 2 are one part', parts.length === 2 && parts.find(p => p.key === 'Right hand').ids.length === 2, JSON.stringify(parts.map(p => p.key)));
  ok('the right hand is the likely tune', FC.defaultPart(parts) === 'Right hand');
  const mel = FC.melody(P, 'Right hand');
  ok('melody takes the top of a chord', mel[0].midi === 76, JSON.stringify(mel));
  ok('a note ends where the next starts', mel[1].step === 4 && mel[1].len === 2 && mel[2].step === 6);
  ok('the second section comes from the second track', mel[mel.length - 1].step === 16 && mel[mel.length - 1].midi === 77);
  const run = Array.from({ length: 12 }, (_, i) => ({ step: i * 2, len: 2, midi: 72 + (i % 5) }));
  const easy = FC.simplify(run, 'easy');
  ok('easy keeps notes on the beat, held longer', easy.length === 6 && easy.every(n => n.step % 4 === 0 && n.len === 4), JSON.stringify(easy));
  ok('a tune with almost nothing on the beat falls back to Normal', FC.simplify(mel, 'easy').some(n => n.step === 6));
  ok('lanes are note names low to high', JSON.stringify(FC.lanes(mel)) === JSON.stringify([2, 4, 5, 7]), JSON.stringify(FC.lanes(mel)));

  const spec = FC.presetSpec({ id: 'hotcross', label: 'Hot Cross Buns', notes: 'E D C  E D C  C C C C  D D D D  E D C' }, 84);
  const A = spec.synths[0].A;
  ok('a first tune: one bar of click, then E', A[0][0] === 16 && A[0][1] === 76);
  ok('a phrase ends on a half note', A[2][2] === 8 && A[0][2] === 4);
  ok('it fits the song', spec.sections[0].bars === Math.ceil((16 + 4 * 15 + 8 * 4) / 16));

  // the judge: hold A for most of the first note, nothing for the second
  const notes = [{ t: 1, d: 1, pc: 9 }, { t: 2, d: 0.5, pc: 11 }];
  const J = FC.createJudge(notes);
  for (let t = 1.05; t < 1.95; t += 0.016) J.frame(t, 440, 0.016);
  for (let t = 2; t < 2.5; t += 0.016) J.frame(t, 0, 0.016);
  const done = J.settle(3);
  ok('held the note: perfect', done[0] && done[0].res === 'perfect', done[0] && done[0].cov.toFixed(2));
  ok('silence: missed', done[1] && done[1].res === 'miss');
  // a flute that plays A 30 cents flat: standard judging is fine (within 60), a strict 20 is not, unless it was learned
  const flatA = 440 * Math.pow(2, -30 / 1200);
  const J3 = FC.createJudge([{ t: 0, d: 1, pc: 9 }], { tolerance: 20 });
  for (let t = 0; t < 1; t += 0.016) J3.frame(t, flatA, 0.016);
  ok('strict: a 30-cent-flat A misses', J3.settle(2)[0].res === 'miss');
  const J4 = FC.createJudge([{ t: 0, d: 1, pc: 9 }], { tolerance: 20, offset: pc => pc === 9 ? -30 : 0 });
  for (let t = 0; t < 1; t += 0.016) J4.frame(t, flatA, 0.016);
  ok('strict, but learned that this flute plays A 30 flat: perfect', J4.settle(2)[0].res === 'perfect');

  // learning: A 30 flat, E 70 sharp (capped), G played as A (a wrong note teaches nothing), C never played
  const held = (f, n, c = 0.9, r = 0.4) => Array.from({ length: n }, () => [f * (1 + (Math.random() - 0.5) * 0.002), r, c]);
  const L = FC.learnTuning({ quiet: Array(30).fill(0.05), notes: { 9: held(flatA, 50, 0.78), 4: held(329.63 * Math.pow(2, 70 / 1200), 50), 7: held(440, 50), 0: [] } });
  ok('learns A is 30 flat', Math.abs(L.offs[9] + 30) <= 2, JSON.stringify(L.offs));
  ok('a note far off is only stretched so far', L.offs[4] === FC.MAX_SHIFT && L.report.find(x => x.pc === 4).capped);
  ok('a wrong note teaches nothing', L.offs[7] == null && !L.report.find(x => x.pc === 7).heard);
  ok('a breathy mic: asks for less clarity, not below the floor', L.clarity < 0.82 && L.clarity >= 0.65, String(L.clarity));
  ok('ignores sounds as quiet as the room', L.level > 0.05 && L.level <= 0.2, String(L.level));
  ok('a note not played uses the flute\'s usual lean', typeof L.avg === 'number');
  const J2 = FC.createJudge([{ t: 0, d: 1, pc: 0 }]);
  for (let t = 0; t < 1; t += 0.016) J2.frame(t, 293.66, 0.016);   // D instead of C
  ok('the wrong note: missed', J2.settle(2)[0].res === 'miss');
}

// ── 1b. the songbook: every bar adds up, chords match, the band and the tune are there ──
{
  console.log('songbook');
  FS.SONGS.forEach(song => { const p = FS.check(song); ok(`${song.label}: bars add up`, !p.length, p.join('; ')); });
  const sp = FS.bookSpec(FS.byId('amazing-grace'));
  const fl = sp.synths.find(t => t.name === 'Flute');
  ok('a tie is one long note (Amazing Grace "me")', fl.A.concat(fl.B, fl.C, fl.D).some(n => n[1] === 86 && n[2] === 20));
  ok('the lead-in ends where bar 1 starts', fl.A[0][0] === 12 - 4 && fl.A[1][0] === 12);
  ok('chords, bass and click come with it', ['Chords', 'Bass', 'Click'].every(n => sp.synths.concat(sp.drums).some(t => t.name === n)));
  const long = FS.bookSpec(FS.byId('ode'));
  ok('past 16 bars: numbered tracks, one part', long.synths.some(t => t.name === 'Flute 2') && long.sections.length === 2);
}

// ── 2. the pitch finder hears made-up flute notes (breathy: a little noise) ──
{
  console.log('pitch finder');
  const rate = 48000;
  const tone = (f, noise) => { const b = new Float32Array(2048); for (let i = 0; i < b.length; i++) { const x = i / rate; b[i] = 0.3 * Math.sin(2 * Math.PI * f * x) + 0.08 * Math.sin(4 * Math.PI * f * x) + 0.03 * Math.sin(6 * Math.PI * f * x) + noise * (Math.random() * 2 - 1); } return b; };
  [[261.63, 0], [523.25, 0.02], [587.33, 0.04], [880, 0.03], [1396.9, 0.02]].forEach(([f, nz]) => {
    const r = PD.detectPitch(tone(f, nz), rate, rate / 2400, rate / 240);
    const n = FC.nameOf(r.freq), want = FC.nameOf(f);
    ok(`hears ${f} Hz as ${FC.NAMES[want.pc]}`, r.clarity >= 0.82 && n && n.pc === want.pc, `${r.freq.toFixed(1)} Hz, clarity ${r.clarity.toFixed(2)}`);
  });
  const hiss = new Float32Array(2048).map(() => (Math.random() * 2 - 1) * 0.1);
  const r = PD.detectPitch(hiss, rate, rate / 2400, rate / 240);
  ok('breath with no note is not a note', !(r.freq > 0 && r.clarity >= 0.82));
}

// ── 3. the TV page, with a pretend phone sending through the server ──
(async () => {
  let chromium; try { ({ chromium } = require('playwright')); } catch (_) { console.log('  (playwright not installed: skipped the page)'); return done(); }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fh-'));
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: Object.assign({}, process.env, { PORT: '5317', DATA_DIR: dir, APP_PASSWORD: '' }), stdio: 'ignore' });
  await wait(800);
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
  const B = 'http://127.0.0.1:5317';
  const errors = [];
  try {
    console.log('TV page');
    const r0 = await fetch(B + '/api/ear/ab12', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"fr":[]}' });
    ok('the ear relay answers (no TV yet)', r0.ok && (await r0.json()).tvs === 0);
    ok('a bad room code is refused', (await fetch(B + '/api/ear/x', { method: 'POST', body: '{}' })).status === 400);

    const page = await browser.newPage({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && !/qrcode|jsdelivr|net::/.test(m.text()) && !/favicon/.test((m.location() && m.location().url) || '')) errors.push(m.text() + ' @' + (m.location() && m.location().url)); });
    page.on('response', r => { if (r.status() === 404) errors.push('404 ' + r.url()); });
    await page.goto(B + '/tv-more.html');
    ok('More menu has Flute Hero', await page.locator('a[href="tv-flute.html"]').count() === 1);
    await page.screenshot({ path: path.join(dir, 'more.png') });
    await page.goto(B + '/tv-flute.html');
    await page.waitForSelector('#songs button[data-book="hot-cross"]');
    const room = await page.locator('#code').textContent();
    ok('not "listening" before a phone has sent anything', /not listening/i.test(await page.locator('#live').textContent()), await page.locator('#live').textContent());
    ok('shows a 4-letter code', /^[A-Z0-9]{4}$/.test(room), room);
    await page.screenshot({ path: path.join(dir, 'menu.png') });
    const flat = await page.evaluate(() => [...document.querySelectorAll('.pick > *')].every(e => e.scrollWidth <= e.clientWidth + 2));
    ok('the menu fits the TV (no sideways scroll)', flat);

    // a phone that hears an A: the menu shows it
    await fetch(B + '/api/ear/' + room, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fr: [[Date.now(), 440, 0.5]] }) });
    await page.waitForFunction(() => /Hearing/.test(document.getElementById('heard').textContent), null, { timeout: 3000 }).catch(() => {});
    ok('the phone\'s note reaches the TV through the server', /Hearing\s*A/.test(await page.locator('#heard').textContent()), await page.locator('#heard').textContent());

    // play Hot Cross Buns along, with a perfect pretend flute: it sends whatever note is due, through the relay
    await page.evaluate(() => { const o = FluteHero.opts(); o.mode = 'along'; o.diff = 'hard'; o.speed = 1; o.delay = 0.18; });
    await page.click('#songs button[data-book="hot-cross"]');
    await page.waitForSelector('[data-go="play"]');
    ok('the part picker offers the flute', /Flute/.test(await page.locator('.parts').textContent()));
    await page.click('[data-go="play"]');
    await page.waitForFunction(() => FluteHero.state() && FluteHero.state().notes.length > 0);
    await page.evaluate(room => {
      // the phone: every 16 ms "hear" the note that was due D seconds ago; post every 40 ms
      const D = FluteHero.delay(), ac = Synth808.ensureContext();
      let batch = [];
      window.__fake = setInterval(() => {
        const G = FluteHero.state(); if (!G) return;
        const due = ac.currentTime - D, n = G.notes.find(x => x.t <= due && due < x.t + x.d - 0.03);
        batch.push([Math.round(performance.timeOrigin + performance.now()), n ? +(523.25 * Math.pow(2, ((n.pc - 0 + 12) % 12) / 12)).toFixed(1) : 0, 0.6]);
      }, 16);
      window.__post = setInterval(() => { if (!batch.length) return; const fr = batch; batch = []; fetch('/api/ear/' + room, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fr }) }); }, 40);
    }, room);
    await wait(9000);
    await page.screenshot({ path: path.join(dir, 'playing.png') });
    await page.waitForSelector('[data-r="again"]', { timeout: 60000 });
    await page.evaluate(() => { clearInterval(window.__fake); clearInterval(window.__post); });
    const res = await page.locator('.res').textContent();
    await page.screenshot({ path: path.join(dir, 'results.png') });
    const perfect = +(res.match(/Perfect (\d+)/) || [])[1], missed = +(res.match(/Missed (\d+)/) || [])[1];
    ok('a flute that plays every note on time scores (nearly) all perfect', perfect >= 15 && missed <= 1, res.replace(/\s+/g, ' '));

    // the same song with silence: everything missed
    await page.click('[data-r="again"]');
    await page.waitForFunction(() => FluteHero.state() && FluteHero.state().notes.length > 0);
    await page.waitForSelector('[data-r="again"]', { timeout: 60000 });
    const res2 = await page.locator('.res').textContent();
    ok('no flute: every note missed', /Perfect 0 · Good 0/.test(res2), res2.replace(/\s+/g, ' '));

    // wait for me: the notes stop until the note is played (this device's ear, fed directly)
    await page.click('[data-r="list"]');
    await page.evaluate(() => { const o = FluteHero.opts(); o.mode = 'wait'; o.diff = 'easy'; });
    await page.click('#songs button[data-book="mary"]');
    await page.click('[data-go="play"]');
    await page.waitForFunction(() => FluteHero.state() && FluteHero.state().waiting, null, { timeout: 8000 });
    const first = await page.evaluate(() => FluteHero.state().waiting.pc);
    await wait(1200);
    ok('wait mode stops on the first note', await page.evaluate(() => !!FluteHero.state().waiting && FluteHero.state().counts.perfect === 0));
    await page.evaluate(() => { window.__w = setInterval(() => { const G = FluteHero.state(); if (!G) return; const n = G.waiting; FluteHero.ingest([[performance.timeOrigin + performance.now(), n ? 523.25 * Math.pow(2, n.pc / 12) : 0, 0.5]], 'local'); }, 30); });
    await page.waitForSelector('[data-r="again"]', { timeout: 60000 });
    await page.evaluate(() => clearInterval(window.__w));
    const res3 = await page.locator('.res').textContent();
    ok('wait mode: played each note when it came = all perfect', /Missed 0/.test(res3) && /100%/.test(res3), `first note ${first}; ` + res3.replace(/\s+/g, ' '));

    // hear it first: the song plays with the tune and nothing is scored; ○ pauses, Quit goes back to the list
    await page.click('[data-r="list"]');
    ok('beat templates are not offered (no tune)', await page.locator('#songs [data-tpl="trap"]').count() === 0 && await page.locator('#songs [data-tpl="ode-to-joy"]').count() === 1);
    await page.click('#songs button[data-tpl="ode-to-joy"]');
    await page.click('[data-go="hear"]');
    await page.waitForFunction(() => FluteHero.state() && FluteHero.state().listen);
    await wait(1500);
    const tuneOn = await page.evaluate(() => { const G = FluteHero.state(), part = FluteHero.song().parts.find(p => p.key === FluteHero.song().part); return part.ids.every(id => !Mixer.get(id).muted); });
    ok('hear it first plays the tune', tuneOn);
    await page.keyboard.press('Escape');
    await page.waitForSelector('[data-p="quit"]');
    await page.click('[data-p="quit"]');
    ok('quit puts the mix back', await page.evaluate(() => !FluteHero.state() && Project.bpm() === FluteHero.song().bpm));

    // slowed to 50%: the notes come twice as far apart but each is held as long as at 100%, and the TV's tune matches
    await page.evaluate(() => { const o = FluteHero.opts(); o.mode = 'along'; o.diff = 'hard'; o.speed = 0.5; o.guide = 'quiet'; });
    await page.click('#songs button[data-book="mary"]');
    await page.waitForSelector('[data-go="play"]'); await page.click('[data-go="play"]');
    await page.waitForFunction(() => FluteHero.state() && FluteHero.state().notes.length > 0);
    const slow = await page.evaluate(() => { const G = FluteHero.state(), S = FluteHero.song(), full = 60 / S.bpm / 4;
      const fl = Project.tracks().find(t => t.name === 'Flute'), first = fl.patterns[0].find(n => n && n.l);
      return { ok: G.notes.every(n => Math.abs(n.d - n.len * full) < 1e-6), apart: Math.abs((G.notes[1].t - G.notes[0].t) - (G.notes[1].step - G.notes[0].step) * full * 2) < 1e-6, l: first.l }; });
    ok('at 50%: each note held as long as at 100%', slow.ok);
    ok('at 50%: the notes come twice as far apart', slow.apart);
    ok('at 50%: the TV\'s tune holds its notes half as many steps', slow.l === 2, String(slow.l));
    await page.keyboard.press('Escape'); await page.waitForSelector('[data-p="help"]');
    await page.click('[data-p="help"]'); await page.waitForSelector('#hok');
    ok('pause has "Reading the screen" help', /bottom edge/.test(await page.locator('#box').textContent()));
    await page.keyboard.press('Escape'); await page.waitForSelector('[data-p="quit"]');
    await page.click('[data-p="quit"]');
    ok('quitting puts the tune\'s note lengths back', await page.evaluate(() => Project.tracks().find(t => t.name === 'Flute').patterns[0].find(n => n && n.l).l === 4));
    await page.evaluate(() => { const o = FluteHero.opts(); o.speed = 1; o.guide = 'off'; });

    // your own library is hidden unless the setting says Shown (it may hold songs kept for private practice)
    await fetch(B + '/api/projects/Private%20practice%20song', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: { version: 3, bpm: 90, tracks: [], sections: [] } }) });
    await page.evaluate(() => { const o = FluteHero.opts(); o.lib = 'hide'; });
    await page.reload(); await page.waitForSelector('#songs button[data-book="hot-cross"]');
    await page.evaluate(() => { FluteHero.opts().lib = 'hide'; });
    ok('library songs start hidden', await page.evaluate(() => FluteHero.opts().lib) === 'hide' && await page.locator('#songs [data-lib]').count() === 0 && !/Your songs/.test(await page.locator('#songs').textContent()));
    await page.click('[data-o="lib"]'); await page.waitForSelector('#songs [data-lib]', { timeout: 4000 }).catch(() => {});
    ok('Shown lists them under Your songs', await page.locator('#songs [data-lib="Private practice song"]').count() === 1);
    await page.click('[data-o="lib"]'); await wait(600);
    ok('Hidden again takes them off the list', await page.locator('#songs [data-lib]').count() === 0);

    // a ? beside every setting; each opens its help, and ○ / Esc closes it
    const qs = await page.$$eval('#opts [data-h]', b => b.map(x => x.dataset.h));
    ok('every setting has a ?', qs.length === 11, qs.join(','));
    let helpOk = true;
    for (const k of qs) { await page.click(`[data-h="${k}"]`); await page.waitForSelector('#hok');
      const t = (await page.locator('#box').textContent()).length; await page.keyboard.press('Escape'); await wait(80);
      if (t < 80 || !(await page.evaluate(() => document.getElementById('ov').hidden))) { helpOk = false; console.log('    help ' + k, t); } }
    ok('each ? explains its setting and closes', helpOk);

    // the manual: loads, every contents / index / help link lands somewhere, every picture is there
    const man = await browser.newPage({ viewport: { width: 1000, height: 800 } });
    const manErr = [];
    man.on('pageerror', e => manErr.push(e.message)); man.on('response', r => { if (r.status() >= 400) manErr.push(r.status() + ' ' + r.url()); });
    await man.goto(B + '/flute-manual');
    await man.waitForFunction(() => window.__manualReady, null, { timeout: 8000 });
    await man.evaluate(async () => { document.querySelectorAll('img').forEach(i => { i.loading = 'eager'; }); await Promise.all([...document.images].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; }))); });   // the book loads pictures lazily
    const links = await man.evaluate(() => [...document.querySelectorAll('a[href^="#"]')].map(a => a.getAttribute('href').slice(1)).filter(id => !document.getElementById(id)));
    ok('manual: every link inside it lands somewhere', links.length === 0, links.join(','));
    ok('manual: has contents, glossary and index', await man.evaluate(() => ['contents', 'glossary', 'index'].every(id => document.getElementById(id)) && document.querySelectorAll('#idx a').length > 80 && document.querySelectorAll('dl.gl dt[id]').length >= 20));
    ok('manual: every picture loads, with its numbered boxes', await man.evaluate(() => [...document.images].every(i => i.naturalWidth > 100) && document.querySelectorAll('.mark').length >= 30));
    const helpSecs = await page.evaluate(() => { const src = [...document.scripts].map(s => s.textContent).join('\n'); return [...src.matchAll(/sec: '([a-z-]+)'/g)].map(m => m[1]); });
    const missing = await man.evaluate(ids => ids.filter(id => !document.getElementById('fh-' + id)), helpSecs);   // Flute Hero = part four of the Rhythm Shop manual
    ok('every help box points at a real section of the manual', helpSecs.length >= 13 && missing.length === 0, missing.join(','));
    ok('manual: no errors', manErr.length === 0, manErr.join(' | '));
    ok('the PDF of the manual is there (the old Flute Hero PDF address leads to it)', (await fetch(B + '/flute-hero-manual.pdf')).headers.get('content-type') === 'application/pdf');
    const old = await browser.newPage(); await old.goto(B + '/flute-hero-manual.html#set-speed'); await old.waitForURL(/manual\.html#fh-set-speed/, { timeout: 5000 }).catch(() => {});
    ok('the old Flute Hero manual address lands on the same page of the Rhythm Shop manual', /manual\.html#fh-set-speed$/.test(old.url()), old.url()); await old.close();
    await man.close();
    for (const [a, to] of [['/flute', '/tv-flute.html'], ['/mic', '/flute-mic.html'], ['/flute-manual', '/manual.html#flute-part']]) {
      const r = await fetch(B + a, { redirect: 'manual' }); ok(`${a} is a short address for ${to}`, r.status === 302 && r.headers.get('location') === to); }

    // tune to my flute: quiet, then each note held; this flute plays everything 35 cents sharp and breathy
    await page.evaluate(() => { const o = FluteHero.opts(); o.tune = null; o.picky = 40; });
    await page.evaluate(() => { window.__tn = setInterval(() => { const T = FluteHero.tuning();
      const pc = T ? T.list[T.i] : 0, f = T && T.step === 'note' ? 523.25 * Math.pow(2, (pc + 0.35) / 12) : 0;
      FluteHero.ingest([[performance.timeOrigin + performance.now(), f, f ? 0.5 : 0.04, f ? 0.74 : 0.2]], 'local'); }, 16); });
    await wait(300);
    await page.evaluate(() => FluteHero.tuneFlute());
    await page.waitForSelector('#tdone', { timeout: 30000 });
    await page.evaluate(() => clearInterval(window.__tn));
    const tune = await page.evaluate(() => FluteHero.opts().tune);
    ok('tuning learned every note about 35 sharp', tune && Object.keys(tune.offs).length === 8 && Object.values(tune.offs).every(c => Math.abs(c - 35) <= 3), JSON.stringify(tune && tune.offs));
    ok('tuning lowered the clarity it asks for (breathy)', tune && tune.clarity < 0.74, String(tune && tune.clarity));
    await page.screenshot({ path: path.join(dir, 'tuned.png') });
    await page.click('#tdone');
    // now a sharp, breathy flute is heard as the note, even on Strict
    await page.evaluate(() => FluteHero.ingest([[performance.timeOrigin + performance.now(), 523.25 * Math.pow(2, 4.35 / 12), 0.5, 0.74]], 'local'));
    await wait(400);
    ok('after tuning, that flute\'s E is taken (strict)', /Hearing\s*E/.test(await page.locator('#heard').textContent()), await page.locator('#heard').textContent());
    await page.evaluate(() => FluteHero.ingest([[performance.timeOrigin + performance.now(), 523.25 * Math.pow(2, 4.35 / 12), 0.03, 0.74]], 'local'));
    await wait(400);
    ok('a sound as quiet as the room is not', !/Hearing\s*E/.test(await page.locator('#heard').textContent()), await page.locator('#heard').textContent());

    // the phone page loads and asks for a code
    const phone = await browser.newPage({ viewport: { width: 390, height: 800 } });
    phone.on('pageerror', e => errors.push('phone: ' + e.message));
    await phone.goto(B + '/flute-mic.html?room=' + room);
    ok('phone page fills the code from the link', await phone.inputValue('#room') === room);
    ok('phone page fits a phone', await phone.evaluate(() => document.documentElement.scrollWidth <= 390));
    await phone.screenshot({ path: path.join(dir, 'phone.png') });
    ok('no page errors', errors.length === 0, errors.join(' | '));
    console.log('  screenshots in ' + dir);
  } catch (e) { fail++; console.log('  FAIL  crashed: ' + e.stack); }
  finally { await browser.close(); server.kill(); }
  done();
})();
function done() { console.log(`\n${pass} passed, ${fail} failed`); process.exitCode = fail ? 1 : 0; }
