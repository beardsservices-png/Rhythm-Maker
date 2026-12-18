// make-flute-manual.js — the pictures for Flute Hero's manual (public/flute-hero-manual.html), taken from the
// real game with a pretend flute, where each numbered box goes, and the manual printed as a PDF.
//
// Re-run it after any change you can see in Flute Hero or its manual:
//   npm install --no-save playwright     (or use one already installed)
//   node tools/make-flute-manual.js      (starts its own server on a spare port, with an empty data folder)
//
// Writes public/manual/flute/<shot>.png, public/manual/flute/callouts.json and public/flute-hero-manual.pdf.

const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'public', 'manual', 'flute');
const PORT = process.env.PORT || 5331;
const B = 'http://127.0.0.1:' + PORT;
const wait = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'fhman-'));
  const server = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: Object.assign({}, process.env, { PORT: String(PORT), DATA_DIR: data, APP_PASSWORD: '' }), stdio: 'ignore' });
  await wait(900);
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
  const callouts = {};
  const LAPTOP = { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5 };
  const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true };

  // A box in % of the picture, from an element (or several: their union)
  async function rectOf(page, sels) {
    return page.evaluate(sels => {
      const rs = sels.map(s => document.querySelector(s)).filter(Boolean).map(e => e.getBoundingClientRect());
      if (!rs.length) return null;
      const x = Math.min(...rs.map(r => r.left)), y = Math.min(...rs.map(r => r.top)), x2 = Math.max(...rs.map(r => r.right)), y2 = Math.max(...rs.map(r => r.bottom));
      const W = innerWidth, H = innerHeight, p = 4;
      return { x: (x - p) / W * 100, y: (y - p) / H * 100, w: (x2 - x + p * 2) / W * 100, h: (y2 - y + p * 2) / H * 100 };
    }, sels);
  }
  async function shot(page, id, marks) {
    await page.screenshot({ path: path.join(OUT, id + '.png') });
    const list = [];
    for (let i = 0; i < marks.length; i++) {
      const m = marks[i];
      const r = Array.isArray(m) || typeof m === 'string' ? await rectOf(page, [].concat(m)) : m;
      if (r) list.push(Object.assign({ n: i + 1 }, clip(r)));
    }
    callouts[id] = list;
    console.log('  ' + id + '.png  (' + list.length + ' boxes)');
  }
  const clip = r => { const x = Math.max(0.3, r.x), y = Math.max(0.3, r.y); return { x: +x.toFixed(2), y: +y.toFixed(2), w: +Math.min(r.w, 99.4 - x).toFixed(2), h: +Math.min(r.h, 99.4 - y).toFixed(2) }; };
  const px = (W, H, x, y, w, h) => ({ x: x / W * 100, y: y / H * 100, w: w / W * 100, h: h / H * 100 });
  // the play screen's layout (the same sums as draw() in tv-flute.html)
  const layout = page => page.evaluate(() => {
    const cv = document.getElementById('cv'), W = cv.clientWidth, H = cv.clientHeight, G = FluteHero.state(), n = G.lanes.length, o = FluteHero.opts();
    const tall = H > W * 1.1, side = tall ? 0 : o.fing === 'show' ? W * 0.27 : W * 0.16, top = tall ? Math.round(Math.min(H * 0.25, 200)) : 0;
    const room = tall ? W * 0.94 : W - side - W * 0.2, lw = tall ? Math.min(room / n, W * 0.22) : Math.min(room / n, W * 0.09);
    const x0 = tall ? (W - lw * n) / 2 : W * 0.2 + (room - lw * n) / 2;
    return { W, H, tall, side, top, lw, n, x0, hitY: H * 0.8 };
  });
  // a pretend flute: plays whatever note is due (miss = a note name it gets wrong on purpose)
  const fakeFlute = (page, miss) => page.evaluate(miss => {
    const ac = Synth808.ensureContext();
    window.__ff = setInterval(() => { const G = FluteHero.state(); if (!G) return; const due = ac.currentTime - FluteHero.delay();
      const n = G.notes.find(x => x.t <= due && due < x.t + x.d - 0.03);
      const f = n && n.pc !== miss ? 523.25 * Math.pow(2, n.pc / 12) * (1 + 0.003 * Math.sin(Date.now() / 300)) : 0;
      FluteHero.ingest([[performance.timeOrigin + performance.now(), f, f ? 0.5 : 0.02, 0.9]], 'local'); }, 20);
  }, miss == null ? -1 : miss);

  try {
    console.log('Flute Hero manual');
    // ── laptop: the menu, with a phone as the microphone (through the server, like the real thing) ──
    let page = await browser.newPage(LAPTOP);
    await page.goto(B + '/tv-flute.html');
    await page.waitForSelector('#songs button[data-book="hot-cross"]');
    const room = (await page.locator('#code').textContent()).trim();
    // the pictures show the live site's address, and a square that opens its microphone page (no code in it: each laptop has its own)
    await page.evaluate(() => { const live = 'rhythm-maker-production.up.railway.app'; document.getElementById('url').textContent = live + '/mic';
      try { const q = qrcode(0, 'M'); q.addData('https://' + live + '/mic'); q.make(); document.getElementById('qr').innerHTML = q.createSvgTag({ cellSize: 6, margin: 0, scalable: true }); } catch (_) {} });
    const phoneSends = setInterval(() => fetch(B + '/api/ear/' + room, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fr: [[Date.now(), 440 * Math.pow(2, 4 / 1200), 0.5, 0.92]] }) }).catch(() => {}), 60);
    await page.waitForFunction(() => /Hearing/.test(document.getElementById('heard').textContent), null, { timeout: 5000 }).catch(() => {});
    await wait(400);
    await shot(page, 'menu-tv', [['#code', '#url', '#qr'], '#heard', '#localMic', '#connHelp', '#songs', '.opts .orow:nth-child(3) > button:first-child', '.opts .orow:nth-child(3) .qb', '#live']);
    clearInterval(phoneSends);

    // the ? beside Speed
    await page.click('[data-h="speed"]'); await wait(300);
    await shot(page, 'help', []);
    await page.click('#hok');

    // the part picker
    await page.evaluate(() => { const o = FluteHero.opts(); o.mode = 'along'; o.diff = 'normal'; o.speed = 1; o.delay = 0.08; o.look = 'normal'; o.fing = 'show'; });
    await page.click('#songs button[data-book="ode"]');
    await page.waitForSelector('[data-go="play"]'); await wait(300);
    await shot(page, 'parts', ['.parts', '[data-go="play"]', '[data-go="hear"]', '[data-ph]']);
    await page.click('[data-go="cancel"]');

    // playing: Amazing Grace at 75%, a flute that plays every note
    await page.evaluate(() => { const o = FluteHero.opts(); o.speed = 0.75; });
    await page.click('#songs button[data-book="amazing-grace"]');
    await page.waitForSelector('[data-go="play"]'); await page.click('[data-go="play"]');
    await page.waitForFunction(() => FluteHero.state() && FluteHero.state().notes.length > 0);
    await fakeFlute(page);
    await wait(12500);
    let L = await layout(page);
    const ry = L.H * 0.68, rx = L.W - L.side + 10, rw = L.side - 30;
    await shot(page, 'play-tv', [
      px(L.W, L.H, 10, 8, L.W * 0.19, 120), px(L.W, L.H, L.x0, 0, L.lw * L.n, 7), px(L.W, L.H, L.x0 + 4, L.H * 0.06, L.lw * L.n - 8, L.hitY - L.H * 0.06 - 26),
      px(L.W, L.H, L.x0, L.hitY - 19, L.lw * L.n, 38), px(L.W, L.H, L.x0, L.hitY + 26, L.lw * L.n, 34),
      px(L.W, L.H, rx - 6, 10, rw + 12, 120 + rw * 0.36 - 22), px(L.W, L.H, rx - 6, 120 + rw * 0.36 - 18, rw * 0.66, rw * 0.36 * 0.5 + 40),
      px(L.W, L.H, rx - 6, ry - 24, rw + 12, 84), px(L.W, L.H, 10, L.H - 76, L.W * 0.17, 60)]);
    await page.evaluate(() => clearInterval(window.__ff));
    await page.keyboard.press('Escape'); await page.waitForSelector('[data-p="quit"]'); await page.click('[data-p="quit"]');

    // the results: Hot Cross Buns, a flute that never gets D
    await page.evaluate(() => { const o = FluteHero.opts(); o.speed = 1; o.diff = 'hard'; });
    await page.click('#songs button[data-book="hot-cross"]');
    await page.waitForSelector('[data-go="play"]'); await page.click('[data-go="play"]');
    await page.waitForFunction(() => FluteHero.state() && FluteHero.state().notes.length > 0);
    await fakeFlute(page, 2);
    await page.waitForSelector('[data-r="again"]', { timeout: 90000 });
    await page.evaluate(() => clearInterval(window.__ff)); await wait(300);
    await shot(page, 'results', ['.res .big', '.rscore', '.rwork', '#box .mt-row']);
    await page.click('[data-r="list"]');

    // Tune to my flute, part way through the first note
    await page.evaluate(() => { window.__tn = setInterval(() => { const T = FluteHero.tuning(); if (!T) return;
      const pc = T.list[T.i], on = T.step === 'note' && (T.notes[pc] || []).length < 26, f = on ? 523.25 * Math.pow(2, (pc + 0.12) / 12) : 0;
      FluteHero.ingest([[performance.timeOrigin + performance.now(), f, f ? 0.5 : 0.03, f ? 0.88 : 0.2]], 'local'); }, 16); });
    await page.evaluate(() => FluteHero.tuneFlute());
    await page.waitForFunction(() => FluteHero.tuning() && FluteHero.tuning().step === 'note' && (FluteHero.tuning().notes[0] || []).length >= 24, null, { timeout: 15000 });
    await wait(150);
    await shot(page, 'tune', []);
    await page.evaluate(() => clearInterval(window.__tn));
    await page.click('#tstop');
    await page.close();

    // ── a phone on its own ──
    page = await browser.newPage(PHONE);
    await page.goto(B + '/tv-flute.html?phone=1');
    await page.waitForSelector('#songs button');
    await shot(page, 'menu-phone', ['#localMic', '#heard', '#connHelp', '#songs']);
    await page.evaluate(() => { const o = FluteHero.opts(); o.mode = 'along'; o.diff = 'normal'; o.speed = 1; o.delay = 0.08; });
    await page.click('#songs button[data-book="ode"]');
    await page.waitForSelector('[data-go="play"]'); await page.click('[data-go="play"]');
    await page.waitForFunction(() => FluteHero.state() && FluteHero.state().notes.length > 0);
    await fakeFlute(page);
    await wait(9000);
    L = await layout(page);
    await shot(page, 'play-phone', [
      px(L.W, L.H, 8, 6, L.W * 0.44, 128), px(L.W, L.H, L.W * 0.47 - 6, 4, L.W * 0.53, L.top - 12),
      px(L.W, L.H, L.x0 + 3, L.top + 12, L.lw * L.n - 6, L.hitY - L.top - 36), px(L.W, L.H, L.x0, L.hitY - 19, L.lw * L.n, 76),
      px(L.W, L.H, 6, L.hitY + 44, L.W - 12, 86)]);
    await page.evaluate(() => clearInterval(window.__ff));
    await page.close();

    // the phone microphone page, as opened from the square
    page = await browser.newPage(PHONE);
    await page.goto(B + '/flute-mic.html?room=' + room);
    await page.waitForSelector('#go');
    await shot(page, 'mic-phone', ['#room', '[data-inst="flute"]', '#go']);
    await page.close();

    fs.writeFileSync(path.join(OUT, 'callouts.json'), JSON.stringify(callouts, null, 1));

    // ── the manual as a PDF (the page's print layout: light, a part per page). Printed twice: the first time to find
    // which page each section lands on, the second with those page numbers in the contents and the index. ──
    page = await browser.newPage({ viewport: { width: 1000, height: 1400 } });
    await page.emulateMedia({ media: 'print' });
    await page.goto(B + '/flute-hero-manual.html');
    await page.waitForFunction(() => window.__manualReady && [...document.images].every(i => i.complete), null, { timeout: 15000 });
    const pdfOpts = file => ({ path: file, format: 'Letter', printBackground: true,
      margin: { top: '14mm', bottom: '16mm', left: '13mm', right: '13mm' }, displayHeaderFooter: true, headerTemplate: '<span></span>',
      footerTemplate: '<div style="font-size:8px;width:100%;text-align:center;color:#777;font-family:Georgia,serif">Flute Hero · user manual · page <span class="pageNumber"></span> of <span class="totalPages"></span></div>' });
    const first = path.join(data, 'first.pdf'), final = path.join(ROOT, 'public', 'flute-hero-manual.pdf');
    await page.pdf(pdfOpts(first));
    let pages = null;
    try { pages = require('child_process').execFileSync('pdftotext', ['-layout', first, '-'], { encoding: 'utf8', maxBuffer: 64e6 }).split('\f'); }
    catch (_) { console.log('  (pdftotext not found: the PDF has no page numbers in its contents)'); }
    if (pages) {
      const squash = t => t.replace(/contents ↑/g, '').replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase();
      const flat = pages.map(squash);
      // every place the contents or the index points to, in the order they come in the manual, with the words to look for
      const targets = await page.evaluate(() => {
        const ids = new Set([...document.querySelectorAll('.toc a, .idx a')].map(a => a.getAttribute('href').slice(1)));
        return [...document.querySelectorAll('[id]')].filter(e => ids.has(e.id)).map(e => {
          const el = e.tagName === 'TR' ? e.querySelector('td') : e.tagName === 'SECTION' ? e.querySelector('h1') : e;
          return { id: e.id, text: el.innerText.replace(/contents ↑/g, '').trim().slice(0, 60) };
        });
      });
      const where = {}; let from = 2;                            // the contents themselves are on the first pages
      for (const t of targets) {
        if (t.id === 'cover') { where.cover = 1; continue; }
        const w = squash(t.text); let found = -1;
        for (let i = from; i < flat.length && w; i++) if (flat[i].includes(w)) { found = i; break; }
        if (found >= 0) { where[t.id] = found + 1; from = found; }
      }
      console.log('  page numbers found for ' + Object.keys(where).length + ' of ' + targets.length + ' places');
      await page.evaluate(where => {
        document.querySelectorAll('.toc a').forEach(a => { const n = where[a.getAttribute('href').slice(1)]; if (n) a.insertAdjacentHTML('beforeend', `<span class="pg">${n}</span>`); });
        document.querySelectorAll('.idx a').forEach(a => { const n = where[a.getAttribute('href').slice(1)]; if (n) a.textContent = 'p. ' + n; });
        const d = document.querySelector('.idx'); if (d) d.insertAdjacentHTML('beforebegin', '<p class="dim">Numbers are page numbers.</p>');
      }, where);
    }
    await page.pdf(pdfOpts(final));
    console.log('  flute-hero-manual.pdf');
    await page.close();
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { await browser.close(); server.kill(); }
})();
