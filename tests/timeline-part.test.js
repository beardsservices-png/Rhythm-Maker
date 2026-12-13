// timeline-part.test.js — a block remembers which part of its pattern it plays (trim from the left = keep the END,
// move or copy it = same part wherever it lands), and the timeline only follows the play line when Follow is on.
//   npm install --no-save playwright
//   node tests/timeline-part.test.js        (starts its own server)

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

// One drum track, a 4-bar pattern A with a different number of hits in each bar (1, 2, 3, 4), so the bar playing can be told apart.
function song(withFrom) {
  const A = new Array(64).fill(false);
  for (let bar = 0; bar < 4; bar++) for (let k = 0; k <= bar; k++) A[bar * 16 + k * 4] = 2;
  const s = { id: 's2', name: 'One', bars: 8, solo: [], cells: { t1: [0, 0, 0, 0, -1, -1, -1, -1] } };
  if (withFrom) s.from = { t1: { 0: 2, 1: 3 } };
  return { version: 3, bpm: 120, mode: 'song', kit: 'trap', swing: 0, key: null,
    tracks: [{ id: 't1', kind: 'drum', name: 'Kick', bars: 4, live: 0, pending: null, edit: 0, sound: { kit: 'trap', role: 'kick' }, pump: 0,
      patterns: [A, new Array(64).fill(false), new Array(64).fill(false), new Array(64).fill(false)] }],
    sections: [s, { id: 's3', name: 'Two', bars: 200, solo: [], cells: { t1: new Array(200).fill(-1) } }], nextId: 4, nextAudioId: 1 };
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-'));
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')],
    { env: Object.assign({}, process.env, { PORT: '5308', DATA_DIR: dir, APP_PASSWORD: '' }), stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 700));
  const B = 'http://127.0.0.1:5308';
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
  try {
    for (const [name, wf] of [['plain', false], ['remembers', true]]) {
      await fetch(`${B}/api/projects/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: song(wf) }) });
    }
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(B + '/studio.html');
    await page.waitForFunction(() => window.__bhsLoad && typeof Project !== 'undefined');
    const hitsAt = (bar) => page.evaluate((bar) => {               // how many hits the bar plays (1-4 = pattern bar 1-4)
      const t = Project.tracks()[0], st = Project.songStateAt(t, bar);
      if (st.v < 0) return 0;
      const pat = t.patterns[st.v], ph = ((st.phase % t.bars) + t.bars) % t.bars;
      return pat.slice(ph * 16, ph * 16 + 16).filter(Boolean).length;
    }, bar);

    console.log('Songs from before play as they did');
    await page.evaluate(() => window.__bhsLoad('plain'));
    await page.evaluate(() => { if (StartScreen.isOpen()) StartScreen.hide(); });
    ok('A 4-bar block on bars 1-4 plays pattern bars 1, 2, 3, 4', [await hitsAt(0), await hitsAt(1), await hitsAt(2), await hitsAt(3)].join() === '1,2,3,4');

    console.log('Trim from the left keeps the end');
    const lane = '.tl-lane[data-track="t1"]';
    const box = async (sel) => page.locator(sel).first().boundingBox();
    const BAR = await page.evaluate(() => parseFloat(getComputedStyle(document.body).getPropertyValue('--bar')) || 0);
    const clip = await box(`${lane} .clip`);
    const barW = clip.width / 4;
    const edge = await box(`${lane} .clip .clip-edge.l`);
    await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
    await page.mouse.down();
    await page.mouse.move(edge.x + edge.width / 2 + barW, edge.y + edge.height / 2, { steps: 4 });
    await page.mouse.move(edge.x + edge.width / 2 + 2 * barW, edge.y + edge.height / 2, { steps: 4 });
    await page.mouse.up();
    let runs = await page.evaluate(() => Project.runs('t1'));
    ok('The block is now bars 3-4', runs.length === 1 && runs[0].start === 2 && runs[0].len === 2, JSON.stringify(runs));
    ok('...and plays the pattern\'s end (bars 3, 4)', (await hitsAt(2)) === 3 && (await hitsAt(3)) === 4);
    ok('Its label says which part', /A · 3–4/.test(await page.textContent(`${lane} .clip`)), await page.textContent(`${lane} .clip`));

    console.log('Moved, it keeps its part');
    const c2 = await box(`${lane} .clip`);
    await page.mouse.move(c2.x + c2.width / 2, c2.y + c2.height / 2);
    await page.mouse.down();
    await page.mouse.move(c2.x + c2.width / 2 - barW, c2.y + c2.height / 2, { steps: 4 });
    await page.mouse.move(c2.x + c2.width / 2 - 2 * barW, c2.y + c2.height / 2, { steps: 4 });
    await page.mouse.up();
    runs = await page.evaluate(() => Project.runs('t1'));
    ok('The block moved to bars 1-2', runs.length === 1 && runs[0].start === 0 && runs[0].len === 2, JSON.stringify(runs));
    ok('...and still plays the end (bars 3, 4) there', (await hitsAt(0)) === 3 && (await hitsAt(1)) === 4);

    console.log('Copied into another section, it keeps its part');
    await page.evaluate(() => { window.__bhsTimeline.select('t1', 0); });
    await page.click('#clipBar button:has-text("Duplicate")');
    ok('The copy plays the end too (bars 3, 4)', (await hitsAt(2)) === 3 && (await hitsAt(3)) === 4);

    console.log('Saved songs keep it');
    await page.evaluate(() => { document.getElementById('projName').value = 'kept part'; });
    await page.evaluate(() => window.__bhsSave({ name: 'kept part' }));
    await page.evaluate(() => window.__bhsLoad('remembers'));
    ok('A saved block that remembers its part plays it after opening', (await hitsAt(0)) === 3 && (await hitsAt(1)) === 4 && (await hitsAt(2)) === 3);
    await page.evaluate(() => window.__bhsLoad('kept part'));
    ok('...including one saved from the timeline', (await hitsAt(0)) === 3 && (await hitsAt(1)) === 4);
    const rendered = await page.evaluate(async () => { const { rendered } = await window.__bhsRender(1, { master: false }); return rendered.duration; });
    ok('It exports', rendered > 1);

    console.log('Follow');
    ok('Follow is off unless switched on', await page.evaluate(() => document.getElementById('followBtn').getAttribute('aria-pressed') === 'false'));
    await page.evaluate(() => { const sc = document.getElementById('arrangeScroll'); sc.scrollLeft = 0; Project.setBpm(220); Transport.seekTo(120 * Project.STEPS_PER_BAR); Transport.play(); });
    await page.waitForTimeout(1200);
    ok('Playing off screen, the view stays put', await page.evaluate(() => document.getElementById('arrangeScroll').scrollLeft === 0));
    await page.click('#followBtn');
    await page.waitForTimeout(1200);
    ok('With Follow on, the view goes with the play line', await page.evaluate(() => document.getElementById('arrangeScroll').scrollLeft > 0));
    ok('Follow is remembered', await page.evaluate(() => localStorage.getItem('bhs.studio.follow') === '1'));
    await page.evaluate(() => Transport.stop());
    ok('No page errors', errors.length === 0, errors.join(' | '));

    console.log('On the TV (its own hidden Studio)');
    const tvCtx = await browser.newContext({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 2 });
    const tv = await tvCtx.newPage();
    tv.on('pageerror', e => errors.push('tv: ' + e.message));
    await tv.addInitScript(() => { window.StudioViewApp = { version: () => 'test' }; localStorage.setItem('bhs.tv.layout', JSON.stringify([['arrange', 12]])); });
    await tv.goto(B + '/tv.html');
    await tv.waitForFunction(() => TvClient.where() === 'tv' && TvClient.status() === 'connected', null, { timeout: 40000 });
    const opened = await tv.evaluate(async () => { for (let i = 0; i < 60; i++) { const r = await TvClient.send('project.open', { name: 'plain' }, { timeout: 20000 }); if (r.ok || !r.error || r.error.code !== 'BUSY') return r; await new Promise(x => setTimeout(x, 150)); } });
    ok('The TV opens the song', opened && opened.ok, JSON.stringify(opened));
    const host = tv.frames().find(f => /studio\.html\?tvhost=1/.test(f.url()));
    const hostHits = (bar) => host.evaluate((bar) => {
      const t = Project.tracks()[0], st = Project.songStateAt(t, bar);
      if (st.v < 0) return 0;
      const pat = t.patterns[st.v], ph = ((st.phase % t.bars) + t.bars) % t.bars;
      return pat.slice(ph * 16, ph * 16 + 16).filter(Boolean).length;
    }, bar);
    await tv.click('.nav >> text=Arrange');
    await tv.waitForSelector('[data-key="ar:c:t1:0"]');
    await tv.evaluate(() => document.querySelector('[data-key="ar:c:t1:0"]').focus());
    await tv.keyboard.press('y');                                                  // △: the bar menu
    await tv.waitForSelector('#overlay .ovi');
    await tv.click('#overlay .ovi >> text=Cut the first bar (keep the end)');
    await host.waitForFunction(() => Project.runs('t1')[0].start === 1);
    const tvRuns = await host.evaluate(() => Project.runs('t1'));
    ok('"Cut the first bar (keep the end)" leaves bars 2-4', tvRuns.length === 1 && tvRuns[0].start === 1 && tvRuns[0].len === 3, JSON.stringify(tvRuns));
    ok('...still playing the pattern\'s bars 2, 3, 4', (await hostHits(1)) === 2 && (await hostHits(2)) === 3 && (await hostHits(3)) === 4);
    await tv.waitForFunction(() => /A·2/.test((document.querySelector('[data-key="ar:c:t1:1"]') || {}).textContent || ''));
    ok('The TV shows which part (A·2)', true);
    // move it to bar 6 through the TV's own command, carrying its part the way hold-LT does
    const moved = await tv.evaluate(() => TvClient.send('arrange.setCells', { edits: [
      { track: 't1', bar: 1, v: -1 }, { track: 't1', bar: 2, v: -1 }, { track: 't1', bar: 3, v: -1 },
      { track: 't1', bar: 5, v: 0, p: 1 }, { track: 't1', bar: 6, v: 0, p: 2 }, { track: 't1', bar: 7, v: 0, p: 3 }] }, { edit: true }));
    await host.waitForFunction(() => Project.cellAt('t1', 5) === 0).catch(() => {});
    ok('Moved on the TV, it keeps playing bars 2, 3, 4', moved.ok && (await hostHits(5)) === 2 && (await hostHits(6)) === 3 && (await hostHits(7)) === 4,
       JSON.stringify(moved).slice(0, 160) + ' ' + JSON.stringify(await host.evaluate(() => Project.runs('t1'))));
    const bad = await tv.evaluate(() => TvClient.send('arrange.setCells', { edits: [{ track: 't1', bar: 0, v: 0, p: 'x' }] }, { edit: true }));
    ok('A bad part is refused', !bad.ok && bad.error && bad.error.code === 'BAD_PAYLOAD', JSON.stringify(bad.error));
    ok('No TV page errors', !errors.some(e => /^tv:/.test(e)), errors.join(' | '));
    await tvCtx.close();
  } catch (e) {
    fail++; console.log('  FAIL  crashed: ' + (e.stack || e));
  } finally {
    await browser.close();
    server.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
