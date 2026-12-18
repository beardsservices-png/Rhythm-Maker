// manual.test.js — the Rhythm Shop manual (public/manual.html) holds together: every link inside it lands on a
// chapter, every picture is there with its numbered boxes, the contents and index are built, and the home page,
// the Studio and the short address all lead to it.
//   node tests/manual.test.js        (starts its own server; needs playwright)
const path = require('path'), fs = require('fs'), os = require('os');
const { spawn } = require('child_process');
let pass = 0, fail = 0;
const ok = (n, c, extra = '') => { if (c) { pass++; console.log('  PASS  ' + n); } else { fail++; console.log('  FAIL  ' + n + '  ' + extra); } };
const wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const { chromium } = require('playwright');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'man-'));
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: Object.assign({}, process.env, { PORT: '5351', DATA_DIR: dir, APP_PASSWORD: '' }), stdio: 'ignore' });
  await wait(800);
  const B = 'http://127.0.0.1:5351';
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    const errs = [];
    page.on('pageerror', e => errs.push(e.message)); page.on('response', r => { if (r.status() >= 400) errs.push(r.status() + ' ' + r.url()); });
    await page.goto(B + '/manual', { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__manualReady, null, { timeout: 8000 });
    await page.evaluate(async () => { document.querySelectorAll('img').forEach(i => { i.loading = 'eager'; }); await Promise.all([...document.images].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; }))); });
    const m = await page.evaluate(() => ({
      broken: [...document.querySelectorAll('a[href^="#"]')].map(a => a.getAttribute('href').slice(1)).filter(id => !document.getElementById(id)),
      chapters: document.querySelectorAll('.wrap h2[id]:not(.nonum)').length,
      toc: document.querySelectorAll('#toc a').length,
      tocFirst: (document.querySelector('#toc a') || {}).textContent,
      idx: document.querySelectorAll('#idx a').length,
      gl: document.querySelectorAll('dl.gl dt[id]').length,
      shots: document.querySelectorAll('figure.shot').length,
      badImg: [...document.images].filter(i => !(i.naturalWidth > 100)).map(i => i.src),
      marks: document.querySelectorAll('.mark').length,
      parts: [...document.querySelectorAll('.part')].map(p => p.textContent),
      host: (document.querySelector('[data-host]') || {}).textContent
    }));
    ok('every link inside the book lands on a chapter', m.broken.length === 0, m.broken.join(','));
    ok('the contents list every chapter', m.toc === m.chapters + 1 && m.chapters >= 45, `${m.toc} / ${m.chapters}`);
    ok('chapter titles are whole in the contents', /^1\. What's in the Rhythm Shop/.test(m.tocFirst || ''), m.tocFirst);
    ok('an index and a glossary', m.idx >= 150 && m.gl >= 30, `${m.idx} ${m.gl}`);
    ok('every picture loads, with numbered boxes', m.badImg.length === 0 && m.shots >= 20 && m.marks >= 80, `${m.shots} ${m.marks} ${m.badImg.join(',')}`);
    ok('Flute Hero is all in the book (no second manual)', await page.evaluate(() => ['fh-setup', 'fh-screen', 'fh-settings', 'fh-tune', 'fh-timing', 'fh-show', 'fh-songbook', 'fh-specs'].every(id => document.getElementById(id)) && !/Each student|band room|Rhythm Shop's owner|person who runs/.test(document.body.innerText)));
    ok('one part for each corner of the shop', ['Welcome', 'Studio', 'Practice', 'Flute Hero', 'Guitar', 'TV', 'Help', 'Appendices'].every(w => m.parts.some(p => p.includes(w))), m.parts.join(' | '));
    ok('the live address is written in', /rhythm-maker-production\.up\.railway\.app/.test(m.host || ''), m.host);
    ok('no errors', errs.length === 0, errs.join(' | '));
    // the ways in
    await page.goto(B + '/index.html');
    ok('home page has a manual card', await page.locator('a.card[href="manual.html"]').count() === 1);
    const studio = fs.readFileSync(path.join(__dirname, '..', 'public', 'studio.html'), 'utf8');
    ok("the Studio's ? Manual opens its part", /href="manual\.html#studio-part"/.test(studio));
    const studioAnchors = [...studio.matchAll(/href="manual\.html#([a-z0-9-]+)"/g)].map(x => x[1]);
    await page.goto(B + '/manual.html'); await page.waitForFunction(() => window.__manualReady);
    const missing = await page.evaluate(ids => ids.filter(id => !document.getElementById(id)), studioAnchors);
    ok("every help link in the Studio lands on its chapter", missing.length === 0, missing.join(','));
    const pdf = await fetch(B + '/rhythm-shop-manual.pdf');
    ok('the book as a PDF', pdf.ok && pdf.headers.get('content-type') === 'application/pdf');
    // a phone
    const phone = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await phone.goto(B + '/manual.html'); await phone.waitForFunction(() => window.__manualReady);
    ok('fits a phone (no sideways scroll)', await phone.evaluate(() => document.documentElement.scrollWidth <= 392));
  } catch (e) { fail++; console.log('  FAIL  crashed: ' + e.stack); }
  finally { await browser.close(); server.kill(); }
  console.log(`\n${pass} passed, ${fail} failed`); process.exitCode = fail ? 1 : 0;
})();
