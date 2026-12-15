// guitar.test.js — guitar lessons: the ear and music facts on their own, the course's own rules (never ask for a note
// before it is taught), then the page on a phone-sized browser with a pretend guitar feeding the ear.
//   npm install --no-save playwright
//   node tests/guitar.test.js        (starts its own server)

const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');

let pass = 0, fail = 0;
const ok = (n, c, extra = '') => { if (c) { pass++; console.log('  PASS  ' + n + (extra ? '  ' + extra : '')); } else { fail++; console.log('  FAIL  ' + n + '  ' + extra); } };
const wait = ms => new Promise(r => setTimeout(r, ms));
const G = require('../public/js/guitar/guitar-core.js');
const LS = require('../public/js/guitar/lessons.js');
const FS = require('../public/js/tv/flute-songs.js');

// ── 1. the ear and the facts ──
{
  console.log('ear and facts');
  const rate = 48000;
  const pluck = (f, nz = 0.004) => { const b = new Float32Array(4096); for (let i = 0; i < b.length; i++) { const x = i / rate; let v = 0; for (let h = 1; h <= 8; h++) v += Math.sin(2 * Math.PI * f * h * x + h) / h; b[i] = 0.14 * v * Math.exp(-x * 1.5) + nz * (Math.random() * 2 - 1); } return b; };
  [40, 45, 50, 55, 59, 64, 65, 67, 72, 76].forEach(m => { const r = G.detect(pluck(G.freqOf(m)), rate); ok(`hears ${G.nameOf(m)} (MIDI ${m})`, Math.round(G.midiOfFreq(r.freq)) === m && r.clarity > 0.85, r.freq.toFixed(1) + ' Hz'); });
  ok('silence is no note', !(G.detect(new Float32Array(4096), rate).freq > 0));
  ok('low E string is string 6, open', JSON.stringify(G.tabOf(40)) === '{"string":0,"fret":0}');
  ok('C is the B string, fret 1', JSON.stringify(G.tabOf(60)) === '{"string":4,"fret":1}');
  ok('tuner: a flat A reads flat', Math.round(G.nearestString(G.freqOf(45) * Math.pow(2, -20 / 1200)).cents) === -20 && G.nearestString(110).index === 1);
  ok('low E and high E are different notes', !G.sameNote(64, 40) && G.sameNote(52, 40));
  ok('echo: a repeat is one extra, still right', G.scoreEcho([64, 62, 60], [64, 62, 62, 60]).ok);
  ok('echo: wrong order is not right', !G.scoreEcho([64, 62, 60], [60, 62, 64]).ok);
  // note events: two plucks of the same note, then a new note
  const T = G.createNoteTracker(); const evs = [];
  const feed = (ms0, ms1, f, rms) => { for (let t = ms0; t < ms1; t += 16) { const e = T.push(t, f, typeof rms === 'function' ? rms(t - ms0) : rms); if (e) evs.push(e); } };
  feed(0, 400, G.freqOf(64), t => 0.2 * Math.exp(-t / 300));
  feed(400, 700, G.freqOf(64), t => t < 30 ? 0.22 : 0.22 * Math.exp(-t / 300));
  feed(700, 1000, G.freqOf(67), 0.15);
  ok('note events: pluck, same note again, new note', evs.length === 3 && evs[0].midi === 64 && evs[1].midi === 64 && evs[2].midi === 67, JSON.stringify(evs));
}

// ── 2. the course: never asks for what has not been taught; every song fits and exists ──
{
  console.log('course');
  const known = new Set();
  let bad = [];
  LS.LESSONS.forEach(l => {
    const now = new Set([...known, ...l.teaches]);
    l.steps.forEach((s, i) => {
      if (!['read', 'any', 'tune', 'find', 'drill', 'echo', 'song'].includes(s.type)) bad.push(`${l.id}#${i} unknown type ${s.type}`);
      const asks = s.type === 'find' ? [s.midi] : s.type === 'drill' ? s.pool : s.type === 'echo' ? s.phrases.flat() : [];
      asks.forEach(m => { if (!now.has(m)) bad.push(`${l.id}#${i} asks for ${G.nameOf(m)} (${m}) before it is taught`); });
      if (s.type === 'drill' && !(s.pass <= s.count)) bad.push(`${l.id}#${i} pass > count`);
      if (s.type === 'echo' && !(s.pass <= s.phrases.length)) bad.push(`${l.id}#${i} pass > phrases`);
      if (s.type === 'song') {
        const song = FS.byId(s.song);
        if (!song) bad.push(`${l.id}#${i} no song ${s.song}`);
        else { const T = G.fitTransposition(FS.tuneMidis(song)); FS.tuneMidis(song).forEach(m => { if (!now.has(m + T)) bad.push(`${l.id}#${i} ${s.song} needs ${G.nameOf(m + T)} (${m + T})`); }); }
        if (s.mode === 'along' && !(s.pass > 0)) bad.push(`${l.id}#${i} play-along with no mark`);
      }
    });
    l.teaches.forEach(m => known.add(m));
  });
  ok('every step only asks for notes already taught, songs included', !bad.length, bad.join(' | '));
  ok('lessons open in order', JSON.stringify(LS.status({ '0-1': {} }).slice(0, 3).map(x => x.state)) === '["done","next","locked"]');
  ok('Level 0 + 1 = 11 lessons', LS.LESSONS.length === 11);
}

// ── 3. the page, phone-sized, with a pretend guitar ──
(async () => {
  let chromium; try { ({ chromium } = require('playwright')); } catch (_) { console.log('  (playwright not installed: skipped the page)'); return done(); }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gt-'));
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: Object.assign({}, process.env, { PORT: '5323', DATA_DIR: dir, APP_PASSWORD: '' }), stdio: 'ignore' });
  await wait(800);
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
  const B = 'http://127.0.0.1:5323';
  const errors = [];
  try {
    console.log('page');
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && !/favicon/.test((m.location() && m.location().url) || '')) errors.push(m.text()); });
    await page.goto(B + '/guitar.html');
    await page.waitForSelector('#nm');
    await page.fill('#nm', 'Sam'); await page.click('#nmGo');
    await page.waitForSelector('#cont');
    ok('asks her name, then shows the next lesson', /Your guitar/.test(await page.locator('#cont').textContent()));
    await page.screenshot({ path: path.join(dir, 'home.png') });
    const fits = async () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    ok('home fits a phone (no sideways scroll)', await fits());

    // helpers inside the page: hold a note, or pluck one (a short note then quiet)
    await page.evaluate(() => {
      const f = m => 440 * Math.pow(2, (m - 69) / 12);
      window.__hold = (m, ms) => new Promise(r => { const t0 = performance.now(); const id = setInterval(() => { GuitarApp.feed(f(m), 0.2); if (performance.now() - t0 > ms) { clearInterval(id); r(); } }, 16); });
      window.__quiet = ms => new Promise(r => { const t0 = performance.now(); const id = setInterval(() => { GuitarApp.feed(0, 0.001); if (performance.now() - t0 > ms) { clearInterval(id); r(); } }, 16); });
      window.__pluck = async m => { await __hold(m, 180); await __quiet(260); };
      GuitarApp.feed(0, 0.001);                    // the ear is "on"
    });

    // lesson 0-1: read, read, read, then "any note"
    await page.click('#cont');
    for (let i = 0; i < 3; i++) { await page.waitForSelector('#ok'); await page.click('#ok'); }
    await page.waitForSelector('text=First sound');
    await page.screenshot({ path: path.join(dir, 'any.png') });
    await page.evaluate(() => __hold(45, 300));
    await page.waitForSelector('#nx', { timeout: 8000 });
    ok('lesson 1 done after the first sound', await page.evaluate(() => !!GuitarApp.P().done['0-1']));
    await page.screenshot({ path: path.join(dir, 'done.png') });

    // lesson 0-2: the six strings, then the drill (plays whatever it asks, one wrong)
    await page.click('#nx'); await page.click('#ok');
    for (const m of [40, 45, 50, 55, 59, 64]) {
      await page.waitForSelector('.target .nt');
      if (m === 40) { await page.screenshot({ path: path.join(dir, 'find.png') }); ok('find step fits a phone', await fits()); }
      await page.evaluate(m => __hold(m, 450), m);
      await wait(1100);
    }
    await page.waitForSelector('#dn');
    await page.screenshot({ path: path.join(dir, 'drill.png') });
    for (let k = 0; k < 8; k++) {
      await page.waitForFunction(() => document.getElementById('dn') && document.getElementById('dn').textContent.length && !/✓|✗/.test(document.getElementById('m').textContent));
      await wait(250);
      const wantWhere = await page.locator('#dw').textContent();
      const want = await page.evaluate(w => [40, 45, 50, 55, 59, 64].find(m => GuitarCore.where(m) === w), wantWhere);
      await page.evaluate(([m, wrong]) => __pluck(wrong ? (m === 40 ? 45 : 40) : m), [want, k === 3]);
      await wait(k === 3 ? 1600 : 700);
    }
    await page.waitForSelector('#nx', { timeout: 10000 });
    const d02 = await page.evaluate(() => GuitarApp.P().done['0-2']);
    ok('drill: 7 of 8 passes the strings lesson', !!d02, JSON.stringify(d02));
    const lastDrill = await page.evaluate(() => GuitarApp.P().log.filter(x => x.type === 'drill').pop());
    ok('the miss is recorded for the coach (numbers only)', lastDrill && lastDrill.right === 7 && lastDrill.misses.length === 1, JSON.stringify(lastDrill));

    // lesson 0-4 (I play, you play): jump there; play back each phrase after the demo
    await page.evaluate(() => GuitarApp.openLesson('0-4'));
    await page.click('#ok'); await page.click('#ok');
    const phrases = [[40, 40, 40], [45, 45, 40, 40], [64, 64, 59, 59], [55, 50, 55, 50]];
    for (let p = 0; p < 4; p++) {
      await page.waitForFunction(() => /Your turn/.test((document.getElementById('eh') || {}).textContent || ''), null, { timeout: 15000 });
      if (p === 0) await page.screenshot({ path: path.join(dir, 'echo.png') });
      for (const m of phrases[p]) await page.evaluate(m => __pluck(m), m);
      await page.evaluate(() => __quiet(1400));                     // a real mic keeps sending quiet frames
      await page.waitForFunction(() => /Spot on|right|hear/.test((document.getElementById('m') || {}).textContent || ''), null, { timeout: 8000 });
    }
    await page.waitForSelector('#nx', { timeout: 20000 });
    ok('I play, you play: 4 phrases back = passed', !!(await page.evaluate(() => GuitarApp.P().done['0-4'])));

    // a song in lesson 1-3: Wait for me, then play along with a perfect pretend guitar
    await page.evaluate(() => GuitarApp.openLesson('1-3'));
    await page.click('#ok');
    await page.click('#sg');
    await page.waitForFunction(() => GuitarApp.game() && GuitarApp.game().waiting, null, { timeout: 15000 });
    await page.screenshot({ path: path.join(dir, 'song-wait.png') });
    await page.evaluate(() => { window.__w = setInterval(() => { const S = GuitarApp.game(); if (!S) return; const n = S.waiting; GuitarApp.feed(n ? 440 * Math.pow(2, (n.midi - 69) / 12) : 0, 0.2); }, 16); });
    await page.waitForSelector('#ok', { timeout: 60000 });
    await page.evaluate(() => clearInterval(window.__w));
    ok('Wait for me: every note played', /Played all 17 notes/.test(await page.locator('#sc').textContent()));
    await page.click('#ok'); await page.click('#ok');
    await page.click('#sg');
    await page.waitForFunction(() => GuitarApp.game() && !GuitarApp.game().wait, null, { timeout: 15000 });
    await page.evaluate(() => { const ac = Synth808.ensureContext(); window.__a = setInterval(() => { const S = GuitarApp.game(); if (!S) return; const due = ac.currentTime - GuitarApp.delay(); const n = S.notes.find(x => x.t <= due && due < x.t + x.d - 0.03); GuitarApp.feed(n ? 440 * Math.pow(2, (n.midi - 69) / 12) : 0, 0.2); }, 16); });
    await wait(7000); await page.screenshot({ path: path.join(dir, 'song-along.png') });
    await page.waitForFunction(() => !GuitarApp.game(), null, { timeout: 90000 });
    await page.evaluate(() => clearInterval(window.__a));
    const txt = await page.locator('#sc').textContent();
    ok('play along with a guitar that plays every note: passes', /(9\d|100)%/.test(txt) && await page.locator('#ok').count() === 1, txt.replace(/\s+/g, ' ').slice(0, 120));

    // tuner: a flat A, then in tune
    await page.click('#tunerBtn');
    await page.evaluate(() => __hold(44.6, 300));
    ok('tuner says tighten for a flat string', /tighten/.test(await page.locator('#tw').textContent()));
    await page.evaluate(() => __hold(45, 900));
    ok('tuner ticks a string held in tune', /In tune/.test(await page.locator('#tw').textContent()) && await page.locator('#tl .ok').count() === 1);
    await page.screenshot({ path: path.join(dir, 'tuner.png') });
    ok('tuner fits a phone', await fits());

    // progress is on the server (the TV and a new phone see it)
    await wait(900);
    const saved = await (await fetch(B + '/api/kv/guitar-progress')).json();
    ok('progress saved on the server', saved.value && saved.value.name === 'Sam' && saved.value.done['0-2'] && saved.value.log.length > 5);
    // ── TV mode: the same progress, the phone through the server, coach notes, the controller, the family band ──
    console.log('TV');
    const tv = await browser.newPage({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
    tv.on('pageerror', e => errors.push('tv: ' + e.message));
    await tv.goto(B + '/tv-more.html');
    ok('TV More menu has Guitar lessons', await tv.locator('a[href="guitar.html?tv=1"]').count() === 1);
    await tv.goto(B + '/guitar.html?tv=1');
    await tv.waitForFunction(() => window.GuitarApp && GuitarApp.room() && document.querySelector('.conn .code'));
    const room = await tv.evaluate(() => GuitarApp.room());
    ok('TV shows a code for the guitar phone', /^[A-Z0-9]{4}$/.test(room) && (await tv.locator('.conn .code').first().textContent()) === room);
    ok('TV picks up her progress from the phone', /Hi Sam/.test(await tv.locator('#main').textContent()));
    ok('coach panel: how it is going', /lessons done/.test(await tv.locator('#coach').textContent()));
    ok('TV home fits the screen sideways', await tv.evaluate(() => document.documentElement.scrollWidth <= 961));
    await tv.screenshot({ path: path.join(dir, 'tv-home.png') });
    // the controller: arrows move the highlight, Enter presses
    await tv.keyboard.press('ArrowDown'); await wait(200);
    ok('controller: the highlight moves', await tv.evaluate(() => document.activeElement && document.activeElement.classList.contains('f')));
    // a pretend guitar phone, through the server's relay (frames every 16 ms, posted every 40 ms, tagged guitar)
    await tv.evaluate(room => {
      const f = m => 440 * Math.pow(2, (m - 69) / 12);
      window.__send = (inst, pick) => { let batch = []; const a = setInterval(() => { const v = pick(); batch.push([Math.round(performance.timeOrigin + performance.now()), v ? +v.toFixed(1) : 0, v ? 0.5 : 0.01, v ? 0.97 : 0.2]); }, 16);
        const b = setInterval(() => { if (!batch.length) return; const fr = batch; batch = []; fetch('/api/ear/' + room, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ v: 1, inst, fr }) }); }, 40);
        return () => { clearInterval(a); clearInterval(b); }; };
      window.__relayHold = (m, ms) => new Promise(r => { const stop = __send('guitar', () => m ? f(m) : 0); setTimeout(() => { stop(); r(); }, ms); });
    }, room);
    await tv.evaluate(() => __relayHold(0, 600));
    ok('the guitar phone shows as listening', /Guitar phone listening/.test(await tv.locator('#ear').textContent()), await tv.locator('#ear').textContent());
    await tv.evaluate(() => GuitarApp.openLesson('1-1', 3));            // "High E string, fret 1: F"
    await tv.waitForSelector('.target .nt');
    ok('coach panel: what to watch for in this lesson', /Fingertip, not the flat/.test(await tv.locator('#coach').textContent()));
    await tv.evaluate(() => __relayHold(67, 900));                       // she plays G (fret 3) instead of F
    ok('a wrong note gives the coach a plain tip', /Right string, wrong fret: that was fret 3, it should be fret 1/.test(await tv.locator('#coach').textContent()), (await tv.locator('#coach .live').textContent().catch(() => '')).slice(0, 120));
    await tv.screenshot({ path: path.join(dir, 'tv-lesson.png') });
    await tv.evaluate(() => __relayHold(65, 700));
    await tv.waitForFunction(() => /step 5 of/.test(document.getElementById('main').textContent), null, { timeout: 5000 }).catch(() => {});
    ok('the right note through the server moves the lesson on', /step 5 of/.test(await tv.locator('#main').textContent()));
    // the family band: two pretend phones playing every note on time
    await tv.evaluate(() => GuitarApp.bandList());
    await tv.waitForSelector('[data-bs="hot-cross"]');
    ok('family band lists songs, flute phone code shown', /Family band/.test(await tv.locator('#main').textContent()) && await tv.locator('[data-bs]').count() >= 8);
    await tv.click('[data-bs="hot-cross"]');
    await tv.waitForFunction(() => GuitarApp.game() && GuitarApp.game().fl, null, { timeout: 15000 });
    await tv.evaluate(() => {
      const ac = Synth808.ensureContext(), f = m => 440 * Math.pow(2, (m - 69) / 12);
      const due = list => { const d = ac.currentTime - GuitarApp.delay(); const n = list.find(x => x.t <= d && d < x.t + x.d - 0.03); return n ? f(n.midi) : 0; };
      window.__stopG = __send('guitar', () => GuitarApp.game() ? due(GuitarApp.game().notes) : 0);
      window.__stopF = __send('flute', () => GuitarApp.game() ? (due(GuitarApp.game().fl.notes) * 2 || 0) : 0);   // the flute an octave up
    });
    await wait(9000); await tv.screenshot({ path: path.join(dir, 'tv-band.png') });
    await tv.waitForSelector('#bagain', { timeout: 90000 });
    await tv.evaluate(() => { __stopG(); __stopF(); });
    const bandTxt = (await tv.locator('#main').textContent()).replace(/\s+/g, ' ');
    const pcts = (bandTxt.match(/(\d+)%/g) || []).map(x => parseInt(x));
    ok('family band: both players scored, both near perfect', pcts.length >= 2 && pcts[0] >= 85 && pcts[1] >= 85, bandTxt.slice(0, 140));
    await tv.screenshot({ path: path.join(dir, 'tv-band-result.png') });
    // the phone page in guitar mode; Flute Hero ignores a guitar phone
    const ph = await browser.newPage({ viewport: { width: 390, height: 800 } });
    await ph.goto(B + '/flute-mic.html?room=' + room + '&inst=guitar');
    ok('phone page opens in guitar mode from the TV link', await ph.evaluate(() => document.querySelector('[data-inst="guitar"]').style.background.includes('amber')));
    await ph.goto(B + '/tv-flute.html'); await ph.waitForSelector('#code');
    const fr = await ph.locator('#code').textContent();
    await fetch(B + '/api/ear/' + fr, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ inst: 'guitar', fr: [[Date.now(), 440, 0.5, 0.95]] }) });
    await wait(500);
    ok('Flute Hero ignores a guitar phone on its code', !/Hearing/.test(await ph.locator('#heard').textContent()));

    // home page link
    await page.goto(B + '/');
    ok('the Rhythm Shop home page links Guitar lessons', await page.locator('a[href="guitar.html"]').count() === 1);
    ok('no page errors', errors.length === 0, errors.join(' | '));
    console.log('  screenshots in ' + dir);
  } catch (e) { fail++; console.log('  FAIL  crashed: ' + e.stack); }
  finally { await browser.close(); server.kill(); }
  done();
})();
function done() { console.log(`\n${pass} passed, ${fail} failed`); process.exitCode = fail ? 1 : 0; }
