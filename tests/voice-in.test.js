// voice-in.test.js — 🎤 Hum in / Tap in: mouth sounds become the notes or hits of the open pattern.
// The microphone itself cannot run in a test, so a synthetic hum / tapping stands in for the take
// (VoiceIn.record is replaced); everything after the take is the real code path.
//   npm install --no-save playwright ; node tests/voice-in.test.js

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

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-'));
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')],
    { env: Object.assign({}, process.env, { PORT: '5306', DATA_DIR: dir, APP_PASSWORD: '' }), stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 700));
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox']
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.accept(d.type() === 'prompt' ? 'Pencil' : undefined));
    await page.goto('http://127.0.0.1:5306/studio.html');
    await page.waitForSelector('.ss-tpl');
    await page.evaluate(() => { StartScreen.choose('blank'); Project.setBpm(100); });
    await page.waitForTimeout(200);

    // Synthetic takes: a hum (sine + harmonics, with gaps) and pencil taps (short noise clicks)
    await page.evaluate(() => {
      const rate = 48000, stepSec = 60 / 100 / 4;
      const mk = (bars) => new AudioBuffer({ length: Math.round(bars * 16 * stepSec * rate), numberOfChannels: 1, sampleRate: rate });
      window.__stepSec = stepSec;
      window.__hum = (bars, notes) => {          // notes: [step, midi, lenSteps]
        const b = mk(bars), d = b.getChannelData(0);
        notes.forEach(([s, m, l]) => {
          const f = 440 * Math.pow(2, (m - 69) / 12), a = Math.round(s * stepSec * rate), z = Math.round((s + l * 0.85) * stepSec * rate);
          for (let i = a; i < z && i < d.length; i++) {
            const t = (i - a) / rate, env = Math.min(1, t / 0.02) * Math.min(1, (z - i) / (0.02 * rate));
            d[i] += 0.35 * env * (Math.sin(2 * Math.PI * f * t) + 0.4 * Math.sin(4 * Math.PI * f * t) + 0.2 * Math.sin(6 * Math.PI * f * t));
          }
        });
        return b;
      };
      window.__taps = (bars, taps) => {          // taps: [step, level 0..1]
        const b = mk(bars), d = b.getChannelData(0); let seed = 7;
        const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
        taps.forEach(([s, lv]) => {
          const a = Math.round(s * stepSec * rate);
          for (let i = 0; i < 0.012 * rate && a + i < d.length; i++) d[a + i] += lv * rnd() * 2 * Math.exp(-i / (0.003 * rate));
        });
        return b;
      };
    });

    // ── the analysis on its own ──
    console.log('Reading a hum');
    const want = [[0, 45, 4], [4, 48, 2], [8, 52, 4], [16, 45, 8], [24, 43, 4], [28, 50, 2]];
    const got = await page.evaluate((want) => {
      const b = window.__hum(2, want);
      return VoiceNotes.humToNotes(b, { stepSec: window.__stepSec, steps: 32, range: [28, 67] }).map(n => [n.s, n.m, n.l]);
    }, want);
    ok('Every hummed note is found', got.length === want.length, JSON.stringify(got));
    ok('...on the right step (within one) and the right pitch', want.every(([s, m], i) => got[i] && Math.abs(got[i][0] - s) <= 1 && got[i][1] === m), JSON.stringify(got));
    const folded = await page.evaluate(() => VoiceNotes.humToNotes(window.__hum(1, [[0, 69, 4]]), { stepSec: window.__stepSec, steps: 16, range: [28, 52] }).map(n => n.m));
    ok('A note outside the instrument\'s range is folded into it (A4 -> A2 or A3 for a bass)', folded.length === 1 && folded[0] >= 28 && folded[0] <= 52 && (folded[0] % 12) === 9, JSON.stringify(folded));
    const silent = await page.evaluate(() => VoiceNotes.humToNotes(window.__hum(1, []), { stepSec: window.__stepSec, steps: 16, range: [28, 67] }).length);
    ok('Silence gives no notes', silent === 0);

    console.log('Reading taps');
    const taps = await page.evaluate(() => VoiceNotes.tapsToSteps(window.__taps(1, [[0, 1], [4, 0.5], [6, 0.12], [8, 1], [12, 0.5]]), { stepSec: window.__stepSec, steps: 16 }));
    ok('Taps land on their steps', [0, 4, 8, 12].every(s => taps[s] > 0) && taps.filter(Boolean).length >= 4, JSON.stringify(taps));
    ok('Hard taps are accents, a gentle one is softer', taps[0] === 3 && taps[8] === 3 && taps[4] < 3, JSON.stringify(taps));
    const quiet = await page.evaluate(() => VoiceNotes.tapsToSteps(window.__taps(1, []), { stepSec: window.__stepSec, steps: 16 }).filter(Boolean).length);
    ok('Silence gives no hits', quiet === 0);

    // ── into a pattern letter, through the real buttons ──
    console.log('Into the open pattern');
    await page.evaluate(() => { const t = Project.addTrack({ kind: 'synth', name: 'Hummer', instrument: 'real-piano', bars: 2 }); window.__hid = t.id; Project.setNotes(t.id, 0, [{ s: 0, m: 60, l: 2 }]); Project.setLive(t.id, 1); App.select(t.id); });
    await page.waitForTimeout(300);
    await page.evaluate(() => { VoiceIn.record = async () => window.__hum(2, [[0, 60, 4], [8, 64, 4], [16, 67, 8]]); });
    await page.locator('#editor .ed-head .micbtn').click();
    await page.waitForFunction(() => Project.track(window.__hid).patterns[1].length > 0, null, { timeout: 8000 });
    const res = await page.evaluate(() => { const t = Project.track(window.__hid); return { B: t.patterns[1].map(n => n.s + ':' + n.m + ':' + n.l).join(' '), A: t.patterns[0].map(n => n.s + ':' + n.m).join(' ') }; });
    const near = (txt, want) => { const a = txt.split(' ').map(x => x.split(':').map(Number)); return a.length === want.length && want.every(([s, m, l], i) => a[i][0] === s && a[i][1] === m && Math.abs(a[i][2] - l) <= 1); };
    ok('The hum went into the picked letter (B), on the right steps and pitches', near(res.B, [[0, 60, 4], [8, 64, 4], [16, 67, 8]]), res.B);
    ok('...and A was not touched', res.A === '0:60', res.A);

    // a locked note in the target stays
    await page.evaluate(() => { const t = Project.track(window.__hid); Project.setNotes(t.id, 1, [{ s: 2, m: 72, l: 2 }]); Project.toggleNoteLock(t.id, 1, 2, 72); VoiceIn.record = async () => window.__hum(2, [[0, 62, 4]]); });
    await page.locator('#editor .ed-head .micbtn').click();
    await page.waitForFunction(() => Project.track(window.__hid).patterns[1].some(n => n.m === 62), null, { timeout: 8000 });
    ok('A locked note survives a new take', await page.evaluate(() => Project.track(window.__hid).patterns[1].some(n => n.m === 72 && n.s === 2)));

    // drum lane
    await page.evaluate(() => { const t = Project.addTrack({ kind: 'drum', name: 'Lane', sound: { kit: Project.kit(), role: 'perc' }, bars: 1 }); window.__did = t.id; Project.setLive(t.id, 2); App.select(t.id); VoiceIn.record = async () => window.__taps(1, [[0, 1], [4, 0.6], [8, 1], [12, 0.6]]); });
    await page.waitForTimeout(300);
    await page.locator('#editor .ed-head .micbtn').click();
    await page.waitForFunction(() => Project.track(window.__did).patterns[2].some(Boolean), null, { timeout: 8000 });
    const dr = await page.evaluate(() => Project.track(window.__did).patterns[2].map((x, i) => x ? i : -1).filter(i => i >= 0).join());
    ok('Taps went into the lane\'s picked letter (C)', dr === '0,4,8,12', dr);

    // a take with nothing in it changes nothing and says so
    await page.evaluate(() => { VoiceIn.record = async () => null; });
    const before = await page.evaluate(() => JSON.stringify(Project.track(window.__did).patterns[2]));
    await page.locator('#editor .ed-head .micbtn').click();
    await page.waitForTimeout(400);
    ok('No recording = nothing changes', (await page.evaluate(() => JSON.stringify(Project.track(window.__did).patterns[2]))) === before);

    // ── the + Add instrument route: name it, then it records into A ──
    console.log('A new named part');
    await page.evaluate(() => { VoiceIn.record = async () => window.__taps(2, [[0, 1], [8, 1], [16, 1], [24, 0.6]]); });
    await page.click('#addTrackBtn');
    ok('The Add menu offers the voice routes', (await page.locator('#addMenu .menuitem', { hasText: 'Hum a tune' }).count()) === 1 && (await page.locator('#addMenu .menuitem', { hasText: 'Tap or beatbox' }).count()) === 1);
    await page.locator('#addMenu .menuitem', { hasText: 'Tap or beatbox' }).click();
    await page.waitForFunction(() => Project.tracks().some(t => t.name === 'Pencil'), null, { timeout: 8000 });
    await page.waitForFunction(() => { const t = Project.tracks().find(x => x.name === 'Pencil'); return t && t.patterns[0].some(Boolean); }, null, { timeout: 8000 });
    const pen = await page.evaluate(() => { const t = Project.tracks().find(x => x.name === 'Pencil'); return { kind: t.kind, hits: t.patterns[0].map((x, i) => x ? i : -1).filter(i => i >= 0).join(), bars: t.bars }; });
    ok('A new drum lane called "Pencil" was made and filled', pen.kind === 'drum' && pen.hits === '0,8,16,24', JSON.stringify(pen));

    await page.evaluate(() => { VoiceIn.record = async () => window.__hum(4, [[0, 50, 4], [16, 53, 8]]); });
    await page.click('#addTrackBtn');
    await page.locator('#addMenu .menuitem', { hasText: 'Hum a tune' }).click();
    await page.waitForFunction(() => { const t = Project.tracks().find(x => x.name === 'Pencil 2'); return t && t.patterns[0].length > 0; }, null, { timeout: 8000 });
    ok('A named instrument is made from a hum (same name gets a number)', await page.evaluate(() => { const t = Project.tracks().find(x => x.name === 'Pencil 2'); return t.kind === 'synth' && t.patterns[0].length === 2; }));

    ok('No page errors', errors.length === 0, errors.join(' | '));
  } catch (e) {
    fail++; console.log('  FAIL  crashed: ' + (e.stack || e));
  } finally {
    await browser.close();
    server.kill();
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
