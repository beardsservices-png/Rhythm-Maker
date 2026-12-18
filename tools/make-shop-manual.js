// make-shop-manual.js — the pictures the Rhythm Shop manual (public/manual.html) takes from outside the Studio
// (the home page, Practice Mode, Guitar lessons, the TV's More pages), where each numbered box goes, and the whole
// book printed as public/rhythm-shop-manual.pdf with page numbers in its contents and index.
//
// The Studio's own pictures come from tools/make-manual.js and Flute Hero's from tools/make-flute-manual.js; run
// those first when their screens change, then this one (it prints the book with all of them in it):
//   node tools/make-shop-manual.js       (starts its own server on a spare port, with an empty data folder)
// Needs playwright, and pdftotext (poppler) for the page numbers.

const { chromium } = require('playwright');
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'public', 'manual', 'shop');
const PORT = process.env.PORT || 5341;
const B = 'http://127.0.0.1:' + PORT;
const wait = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'shopman-'));
  const server = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: Object.assign({}, process.env, { PORT: String(PORT), DATA_DIR: data, APP_PASSWORD: '' }), stdio: 'ignore' });
  await wait(900);
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
  const callouts = {};
  const LAPTOP = { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5 };
  const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true };
  const TV = { viewport: { width: 960, height: 540 }, deviceScaleFactor: 2 };

  // a box in % of the whole page (the picture is the full page), from one element or several (their union)
  const rectOf = (page, sels) => page.evaluate(sels => {
    const rs = sels.map(s => document.querySelector(s)).filter(Boolean).map(e => e.getBoundingClientRect());
    if (!rs.length) return null;
    const W = document.documentElement.scrollWidth, H = Math.max(document.documentElement.scrollHeight, innerHeight), p = 4;
    const x = Math.min(...rs.map(r => r.left)) + scrollX, y = Math.min(...rs.map(r => r.top)) + scrollY;
    const x2 = Math.max(...rs.map(r => r.right)) + scrollX, y2 = Math.max(...rs.map(r => r.bottom)) + scrollY;
    return { x: (x - p) / W * 100, y: (y - p) / H * 100, w: (x2 - x + p * 2) / W * 100, h: (y2 - y + p * 2) / H * 100 };
  }, sels);
  const clip = r => { const x = Math.max(0.3, r.x), y = Math.max(0.3, r.y); return { x: +x.toFixed(2), y: +y.toFixed(2), w: +Math.min(r.w, 99.4 - x).toFixed(2), h: +Math.min(r.h, 99.4 - y).toFixed(2) }; };
  async function shot(page, id, marks, full) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: path.join(OUT, id + '.png'), fullPage: !!full });
    const list = [];
    for (let i = 0; i < marks.length; i++) { const r = await rectOf(page, [].concat(marks[i])); if (r) list.push(Object.assign({ n: i + 1 }, clip(r))); }
    callouts[id] = list;
    console.log('  ' + id + '.png  (' + list.length + ' boxes)');
  }

  try {
    console.log('Rhythm Shop manual');
    let page = await browser.newPage(LAPTOP);
    await page.goto(B + '/index.html'); await page.waitForSelector('a.card'); await wait(300);
    await shot(page, 'home', ['a.card[href="practice.html"]', 'a.card[href="tv-flute.html"]', 'a.card[href="guitar.html"]', 'a.card[href="studio.html"]', 'a.card[href="tv.html"]', 'a.card[href="manual.html"]'], true);
    await page.close();

    page = await browser.newPage(Object.assign({}, LAPTOP, { viewport: { width: 1280, height: 900 } }));
    await page.goto(B + '/practice.html'); await page.waitForSelector('#instPicker button');
    const flute = page.locator('#instPicker button', { hasText: 'Flute' }); if (await flute.count()) await flute.first().click();
    await page.click('#loadPresetBtn'); await wait(500);
    await shot(page, 'practice', ['#instPicker', ['#presetSel', '#loadPresetBtn'], ['#modeSel', '#toggleBuilderBtn'], '#laneWrap', ['#targetName', '#mainDiagram', '#nextName', '#nextDiagram'], ['#micBtn', '#skipBtn', '#restartBtn', '#newDrillBtn'], '#settingsBtn'], true);
    await page.close();

    page = await browser.newPage(PHONE);
    await page.goto(B + '/guitar.html'); await wait(800);
    if (await page.locator('#nm').count()) { await page.fill('#nm', 'Sam'); await page.click('#nmGo'); await wait(600); }
    await shot(page, 'guitar', []);
    await page.close();

    page = await browser.newPage(TV);
    await page.goto(B + '/tv-more.html'); await wait(800);
    await shot(page, 'tv-more', []);
    await page.goto(B + '/tv-rhythm.html'); await wait(1500);
    await shot(page, 'tv-rhythm', []);
    await page.close();

    fs.writeFileSync(path.join(OUT, 'callouts.json'), JSON.stringify(callouts, null, 1));

    // ── the whole book as a PDF, printed twice: once to find each chapter's page, then with the numbers in ──
    page = await browser.newPage({ viewport: { width: 1000, height: 1400 } });
    await page.emulateMedia({ media: 'print' });
    await page.goto(B + '/manual.html');
    await page.waitForFunction(() => window.__manualReady, null, { timeout: 15000 });
    await page.evaluate(async () => { document.querySelectorAll('img[loading="lazy"]').forEach(i => { i.loading = 'eager'; }); await Promise.all([...document.images].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; }))); });
    const pdfOpts = file => ({ path: file, format: 'Letter', printBackground: true,
      margin: { top: '14mm', bottom: '16mm', left: '13mm', right: '13mm' }, displayHeaderFooter: true, headerTemplate: '<span></span>',
      footerTemplate: '<div style="font-size:8px;width:100%;text-align:center;color:#777;font-family:Georgia,serif">Rhythm Shop · the manual · page <span class="pageNumber"></span> of <span class="totalPages"></span></div>' });
    const first = path.join(data, 'first.pdf'), final = path.join(ROOT, 'public', 'rhythm-shop-manual.pdf');
    await page.pdf(pdfOpts(first));
    let pages = null;
    try { pages = execFileSync('pdftotext', ['-layout', first, '-'], { encoding: 'utf8', maxBuffer: 128e6 }).split('\f'); }
    catch (_) { console.log('  (pdftotext not found: no page numbers in the contents)'); }
    if (pages) {
      const squash = t => t.replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase();
      const flat = pages.map(squash);
      const targets = await page.evaluate(() => {
        const ids = new Set([...document.querySelectorAll('.toc-auto a, .idx a')].map(a => a.getAttribute('href').slice(1)));
        return [...document.querySelectorAll('[id]')].filter(e => ids.has(e.id)).map(e => {
          const el = e.tagName === 'TR' ? e.querySelector('td') : e.tagName === 'SECTION' ? e.querySelector('h1') : e;
          return { id: e.id, text: el.innerText.trim().slice(0, 60) };
        });
      });
      // past the contents: the first page that holds the first chapter's opening words
      let from = flat.findIndex(t => t.includes(squash('The Rhythm Shop is a music workshop that runs in a web browser')));
      if (from < 0) from = 2;
      const where = { cover: 1 };
      for (const t of targets) {
        if (t.id === 'cover') continue;
        const w = squash(t.text); let found = -1;
        for (let i = from; i < flat.length && w; i++) if (flat[i].includes(w)) { found = i; break; }
        if (found >= 0) { where[t.id] = found + 1; from = found; }
      }
      console.log('  page numbers found for ' + (Object.keys(where).length - 1) + ' of ' + targets.length + ' places');
      await page.evaluate(where => {
        document.querySelectorAll('.toc-auto a').forEach(a => { const n = where[a.getAttribute('href').slice(1)]; if (n) a.insertAdjacentHTML('beforeend', `<span class="pg">${n}</span>`); });
        document.querySelectorAll('.idx a').forEach(a => { const n = where[a.getAttribute('href').slice(1)]; if (n) a.textContent = 'p. ' + n; });
        const note = document.querySelector('.idxnote'); if (note) note.textContent = 'Numbers are page numbers.';
      }, where);
    }
    await page.pdf(pdfOpts(final));
    console.log('  rhythm-shop-manual.pdf');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { await browser.close(); server.kill(); }
})();
