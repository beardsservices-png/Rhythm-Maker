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

// ── 1b. chords: the 12 note names heard, which shape, what's wrong, each strum ──
{
  console.log('chords');
  const rate = 48000, N = 8192;
  const strumBuf = (midis) => { const b = new Float32Array(N); midis.forEach((m, i) => { const f = G.freqOf(m), d = i * 0.008; for (let k = 0; k < N; k++) { const x = k / rate - d; if (x < 0) continue; let v = 0; for (let h = 1; h <= 7; h++) v += Math.sin(2 * Math.PI * f * h * x + h) / (h * 1.1); b[k] += 0.06 * v * Math.exp(-x * 2); } }); for (let k = 0; k < N; k++) b[k] += 0.003 * (Math.random() * 2 - 1); return b; };
  const ids = Object.keys(G.CHORDS);
  ids.forEach(id => { const r = G.createChromaEar()(strumBuf(G.chordMidis(id)), rate); ok(`hears the ${G.CHORDS[id].label} chord`, G.chordMatches(r.chroma, id, ids) && !G.chordHints(id, r.chroma).length, G.classifyChord(r.chroma, ids).best); });
  const am = G.chordMidis('Am'); am[3] = 59;
  let r = G.createChromaEar()(strumBuf(am), rate);
  ok('A minor with the B string open: not A minor, and says why', !G.chordMatches(r.chroma, 'Am', ids) && /B rang open instead of fret 1/.test(G.chordHints('Am', r.chroma)[0]));
  r = G.createChromaEar()(strumBuf([40, 45, 50].concat(G.chordMidis('easyC'))), rate);
  ok('easy C with the thick strings strummed too: says strum only the thin ones', /strum only the 3 thinnest/.test(G.chordHints('easyC', r.chroma).join(' ')));
  // strums: a down-up pattern at 90 bpm, audio cut into phone-sized frames
  const L = rate * 4, sig = new Float32Array(L), beat = 60 / 90 / 2, times = [];
  for (let i = 0; 0.3 + i * beat < 3.6; i++) { const t0 = 0.3 + i * beat; times.push(t0); const ms = i % 2 ? G.chordMidis('Em').reverse() : G.chordMidis('Em');
    ms.forEach((m, j) => { const f = G.freqOf(m), d = t0 + j * 0.007; for (let k = Math.floor(d * rate); k < L; k++) { const x = k / rate - d; let v = 0; for (let h = 1; h <= 6; h++) v += Math.sin(2 * Math.PI * f * h * x + h) / h; sig[k] += (i % 2 ? 0.035 : 0.06) * v * Math.exp(-x * 3); } }); }
  const ear = G.createChromaEar(), det = G.createStrumDetector(), found = [];
  for (let end = N; end < L; end += 800) { const rr = ear(sig.subarray(end - N, end), rate); let rms = 0; for (let i = end - 2048; i < end; i++) rms += sig[i] * sig[i]; if (det.push(end / rate * 1000, rr.flux, Math.sqrt(rms / 2048))) found.push(end / rate); }
  const got = times.filter(t => found.some(x => x >= t - 0.01 && x <= t + 0.12)).length;
  ok('every strum is caught, down and up (and nothing extra)', got === times.length && found.length === times.length, `${got} of ${times.length}, ${found.length} found`);
  const sc = G.scoreStrums([1, 2, 3, 4], [{ t: 1.05, clean: true }, { t: 3.01, clean: false }, { t: 3.5, clean: true }]);
  ok('strum score: in time and clean counts most', sc.hits === 2 && sc.clean === 1 && sc.score === 38);
  const bl = G.chordBlocks(FS.chordTimeline(FS.byId('hot-cross')));
  ok('a song\'s chords become blocks (C C C joined)', bl.length === 5 && bl[0].len === 40 && bl[0].shape === 'easyC' && bl[1].shape === 'easyG');
  const blocks = [{ t: 0, d: 2, shape: 'Em' }, { t: 2, d: 2, shape: 'D' }], J = G.createChordJudge(blocks, ids), em = new Array(12).fill(0.05);
  [4, 7, 11].forEach(p => { em[p] = 1; });
  for (let t = 0.1; t < 1.9; t += 0.016) J.frame(t, em, true, 0.016);
  for (let t = 2; t < 4; t += 0.016) J.frame(t, em, true, 0.016);
  const jd = J.settle(10);
  ok('chord judge: right chord held = perfect, wrong chord = miss', jd[0].res === 'perfect' && jd[1].res === 'miss');
}

// ── 2. the course: never asks for what has not been taught; every song fits and exists ──
{
  console.log('course');
  const known = new Set(), kc = new Set();
  let bad = [];
  LS.LESSONS.forEach(l => {
    const now = new Set([...known, ...l.teaches]), nowC = new Set([...kc, ...(l.chords || [])]);
    l.steps.forEach((s, i) => {
      const wantsC = s.type === 'chord' || s.type === 'strum' ? [s.chord] : s.type === 'chordDrill' ? s.pool : s.type === 'changes' ? [s.a, s.b] : [];
      wantsC.forEach(c => { if (!G.CHORDS[c]) bad.push(`${l.id}#${i} no chord ${c}`); else if (!nowC.has(c)) bad.push(`${l.id}#${i} asks for ${c} before it is taught`); });
      if (s.type === 'chordSong') {
        const so = FS.byId(s.song) || LS.jamById(s.song);
        if (!so) bad.push(`${l.id}#${i} no song ${s.song}`);
        else { if (FS.check(so).length) bad.push(`${l.id}#${i} ${s.song}: ${FS.check(so).join('; ')}`);
          G.chordBlocks(FS.chordTimeline(so)).forEach(b => { if (!b.shape) bad.push(`${l.id}#${i} ${s.song} has ${b.chord}, no shape`); else if (!nowC.has(b.shape)) bad.push(`${l.id}#${i} ${s.song} needs ${b.shape} before it is taught`); }); }
        if (s.mode === 'along' && !(s.pass > 0)) bad.push(`${l.id}#${i} play-along with no mark`);
      }
      if (s.type === 'strum' && !(/^[DU.]{16}$/.test(s.pattern) && s.pass > 0)) bad.push(`${l.id}#${i} bad strum pattern`);
      if (s.type === 'changes' && !(s.goal > 0 && s.seconds > 0)) bad.push(`${l.id}#${i} changes with no goal`);
      if (!['read', 'any', 'tune', 'find', 'drill', 'echo', 'song', 'chord', 'chordDrill', 'changes', 'strum', 'chordSong'].includes(s.type)) bad.push(`${l.id}#${i} unknown type ${s.type}`);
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
    l.teaches.forEach(m => known.add(m)); (l.chords || []).forEach(c => kc.add(c));
  });
  ok('every step only asks for notes and chords already taught, songs and jams included', !bad.length, bad.join(' | '));
  ok('every chord shape is taught somewhere', Object.keys(G.CHORDS).every(c => kc.has(c)));
  ok('lessons open in order', JSON.stringify(LS.status({ '0-1': {} }).slice(0, 3).map(x => x.state)) === '["done","next","locked"]');
  ok('Levels 0-3 = 24 lessons', LS.LESSONS.length === 24);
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
    // ── chords on the phone: a chord, strumming on the clicks, one-minute changes (shortened), a chord song ──
    console.log('chords on the phone');
    await page.evaluate(() => {
      window.__tmpl = id => { const c = new Array(12).fill(0.06); GuitarCore.CHORDS[id].tones.forEach(p => { c[p] = 1; }); return c; };
      window.__chordHold = (id, ms, firstFlux) => new Promise(r => { const t0 = performance.now(); let first = true; const iv = setInterval(() => { GuitarApp.feedChroma(id ? __tmpl(id) : new Array(12).fill(0.05), id ? 0.2 : 0.002, first && firstFlux ? 60 : 1); first = false; if (performance.now() - t0 > ms) { clearInterval(iv); r(); } }, 16); });
    });
    await page.evaluate(() => GuitarApp.openLesson('2-1'));
    await page.waitForSelector('svg.cbx');
    await page.screenshot({ path: path.join(dir, 'chord-read.png') });
    await page.click('#ok');
    await page.waitForSelector('#hearit');
    const amBad = await page.evaluate(() => { const c = __tmpl('easyC'); c[0] = 0.05; c[11] = 1; return c; });   // C missing, B open instead
    await page.evaluate(c => new Promise(r => { const t0 = performance.now(); const iv = setInterval(() => { GuitarApp.feedChroma(c, 0.2, 1); if (performance.now() - t0 > 1800) { clearInterval(iv); r(); } }, 16); }), amBad);
    ok('a chord with the fretted string open: the hint names it', /B rang open instead of fret 1/.test(await page.locator('#m').textContent()), await page.locator('#m').textContent());
    await page.screenshot({ path: path.join(dir, 'chord-hint.png') });
    await page.evaluate(() => __chordHold('easyC', 900, true));
    await page.waitForSelector('#ok', { timeout: 5000 });
    ok('easy C held: the chord step passes', /What a chord is/.test(await page.locator('#main').textContent()));
    await page.click('#ok');                                              // strumming text
    await page.waitForSelector('#sgo'); await page.click('#sgo');
    await page.waitForFunction(() => GuitarApp.strumPlan() && GuitarApp.strumPlan().length);
    await page.evaluate(() => {                                           // strum on every arrow: a flux spike right on time, the chord ringing between
      const ac = Synth808.ensureContext(), plan = GuitarApp.strumPlan().slice(); let k = 0;
      window.__sp = setInterval(() => { const at = ac.currentTime - GuitarApp.delay(); let spike = false; while (k < plan.length && plan[k].t <= at) { spike = true; k++; }
        GuitarApp.feedChroma(__tmpl('easyC'), 0.2, spike ? 60 : 1); }, 16);
    });
    await wait(2500); await page.screenshot({ path: path.join(dir, 'strum.png') });
    await page.waitForFunction(() => GuitarApp.P().log.some(x => x.type === 'strum'), null, { timeout: 30000 });
    await page.evaluate(() => clearInterval(window.__sp));
    const strumLog = await page.evaluate(() => GuitarApp.P().log.filter(x => x.type === 'strum').pop());
    ok('strumming on every click, the right chord: passes', strumLog.ok && strumLog.score >= 90, JSON.stringify(strumLog));
    // one-minute changes, shortened to 8 seconds for the test
    await page.evaluate(() => { const st = GuitarLessons.byId('2-3').steps[1]; st.seconds = 8; st.goal = 4; GuitarApp.openLesson('2-3', 1); });
    await page.waitForSelector('#cc');
    await page.evaluate(async () => { for (let i = 0; i < 7; i++) await __chordHold(i % 2 ? 'easyG' : 'easyC', 1200, true); });
    await page.waitForFunction(() => /changes/.test(document.getElementById('m').textContent), null, { timeout: 12000 });
    const chg = await page.locator('#m').textContent();
    ok('one-minute changes: each clean switch counts', /^[4-7] changes\. Goal reached/.test(chg), chg);
    await page.screenshot({ path: path.join(dir, 'changes.png') });
    await wait(2200);                                                     // let the step move itself on first
    // a chord song, play along, a strummer who always has the right chord
    await page.evaluate(() => GuitarApp.openLesson('2-3', 3));
    await page.click('#sg');
    await page.waitForFunction(() => GuitarApp.game() && GuitarApp.game().chordMode, null, { timeout: 15000 });
    await page.evaluate(() => { const ac = Synth808.ensureContext(); window.__cs = setInterval(() => { const S = GuitarApp.game(); if (!S) return; const at = ac.currentTime - GuitarApp.delay();
      const b = S.notes.find(x => x.t <= at && at < x.t + x.d); GuitarApp.feedChroma(b && b.shape ? __tmpl(b.shape) : new Array(12).fill(0.05), b ? 0.2 : 0.002, 1); }, 16); });
    await wait(6000); await page.screenshot({ path: path.join(dir, 'chord-song.png') });
    await page.waitForFunction(() => !GuitarApp.game(), null, { timeout: 90000 });
    await page.evaluate(() => clearInterval(window.__cs));
    const cst = (await page.locator('#sc').textContent()).replace(/\s+/g, ' ');
    ok('a chord song with the right chords all the way: passes', /(9\d|100)%/.test(cst) && await page.locator('#ok').count() === 1, cst.slice(0, 120));
    ok('chord screens fit a phone', await fits());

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
    // the family band again, guitar on the chords: chord frames through the relay, the flute on the tune
    await tv.evaluate(() => GuitarApp.bandList());
    await tv.waitForSelector('#bpart'); await tv.click('#bpart');
    await tv.waitForSelector('[data-bs="hot-cross"]');
    ok('family band: guitar can play the chords', /Guitar plays: the chords/.test(await tv.locator('#bpart').textContent()));
    await tv.click('[data-bs="hot-cross"]');
    await tv.waitForFunction(() => GuitarApp.game() && GuitarApp.game().chordMode && GuitarApp.game().fl, null, { timeout: 15000 });
    await tv.evaluate(room => {
      const ac = Synth808.ensureContext(), f = m => 440 * Math.pow(2, (m - 69) / 12);
      const tm = id => { const c = new Array(12).fill(0.06); GuitarCore.CHORDS[id].tones.forEach(p => { c[p] = 1; }); return c; };
      const post = (inst, fr) => fetch('/api/ear/' + room, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ v: 1, inst, fr }) });
      let gb = [], fb = [];
      window.__cg = setInterval(() => { const S = GuitarApp.game(); if (!S) return; const at = ac.currentTime - GuitarApp.delay(), now = Math.round(performance.timeOrigin + performance.now());
        const b = S.notes.find(x => x.t <= at && at < x.t + x.d); gb.push([now, 0, b ? 0.5 : 0.01, 0.3, b && b.shape ? tm(b.shape) : new Array(12).fill(0.05), 1]);
        const n = S.fl.notes.find(x => x.t <= at && at < x.t + x.d - 0.03); fb.push([now, n ? +(f(n.midi)).toFixed(1) : 0, n ? 0.5 : 0.01, n ? 0.95 : 0.2]); }, 16);
      window.__cp = setInterval(() => { if (gb.length) { post('guitar', gb); gb = []; } if (fb.length) { post('flute', fb); fb = []; } }, 40);
    }, room);
    await wait(7000); await tv.screenshot({ path: path.join(dir, 'tv-band-chords.png') });
    await tv.waitForSelector('#bagain', { timeout: 90000 });
    await tv.evaluate(() => { clearInterval(window.__cg); clearInterval(window.__cp); });
    const bc = (await tv.locator('#main').textContent()).replace(/\s+/g, ' ');
    const bp = (bc.match(/(\d+)%/g) || []).map(x => parseInt(x));
    ok('family band, chords + flute through the server: both near perfect', bp.length >= 2 && bp[0] >= 85 && bp[1] >= 85 && /chords/.test(bc), bc.slice(0, 160));

    // the phone page in guitar mode; Flute Hero ignores a guitar phone
    const ph = await browser.newPage({ viewport: { width: 390, height: 800 } });
    await ph.goto(B + '/flute-mic.html?room=' + room + '&inst=guitar');
    ok('phone page opens in guitar mode from the TV link', await ph.evaluate(() => document.querySelector('[data-inst="guitar"]').style.background.includes('amber')));
    await ph.goto(B + '/tv-flute.html?tv=1'); await ph.waitForSelector('#code');      // the TV layout (a phone-sized window gets the phone layout)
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
