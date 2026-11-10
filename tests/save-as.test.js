// save-as.test.js — saving never silently replaces another track, and older versions come back.
//   npm install --no-save playwright
//   node tests/save-as.test.js        (starts its own server)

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
    { env: Object.assign({}, process.env, { PORT: '5304', DATA_DIR: dir, APP_PASSWORD: '' }), stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 700));
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox']
  });
  const B = 'http://127.0.0.1:5304';
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    let dialogs = [];
    let answer = null;                       // what to type into a prompt / answer to a confirm
    page.on('dialog', async d => { dialogs.push(d.type() + ': ' + d.message().split('\n')[0]); if (d.type() === 'prompt') await d.accept(answer == null ? d.defaultValue() : answer); else if (answer === false) await d.dismiss(); else await d.accept(); });
    await page.goto(B + '/studio.html');
    await page.waitForSelector('.ss-tpl');
    const list = async () => (await (await page.request.get(B + '/api/projects')).json()).names.sort();
    const bpmOf = async (name) => (await (await page.request.get(B + '/api/projects/' + encodeURIComponent(name))).json()).data.bpm;
    const nameBox = () => page.inputValue('#projName');

    // A new song, saved
    await page.evaluate(() => StartScreen.choose('trap'));
    await page.waitForTimeout(200);
    await page.fill('#projName', 'My Song');
    await page.click('#saveBtn');
    await page.waitForTimeout(500);
    ok('First save creates it', (await list()).join() === 'My Song');

    // Save as…: a copy under a new name; the original stays exactly as it was
    await page.evaluate(() => Project.setBpm(111));
    answer = 'My Song 2';
    await page.click('#saveAsBtn');
    await page.waitForTimeout(500);
    ok('Save as… asks for a name, starting from "<name> copy"', dialogs.some(d => /^prompt: Save a copy as/.test(d)));
    ok('...and makes a second track', (await list()).join() === 'My Song,My Song 2');
    ok('...the original keeps its old tempo', (await bpmOf('My Song')) === 140 && (await bpmOf('My Song 2')) === 111);
    ok('...and the name box now shows the copy', (await nameBox()) === 'My Song 2');

    // Save on the open track updates it, no question asked
    dialogs = [];
    await page.evaluate(() => Project.setBpm(120));
    await page.click('#saveBtn');
    await page.waitForTimeout(500);
    ok('Save on the open track just updates it (no question)', dialogs.length === 0 && (await bpmOf('My Song 2')) === 120);

    // Typing the name of ANOTHER track and pressing Save asks first
    await page.fill('#projName', 'My Song');
    await page.evaluate(() => Project.setBpm(99));
    answer = false;
    dialogs = [];
    await page.click('#saveBtn');
    await page.waitForTimeout(500);
    ok('Saving over a different existing track asks first', dialogs.some(d => /already saved/.test(d)));
    ok('...and Cancel leaves it alone', (await bpmOf('My Song')) === 140);

    answer = true;
    dialogs = [];
    await page.click('#saveBtn');
    await page.waitForTimeout(600);
    ok('...OK replaces it', (await bpmOf('My Song')) === 99);

    // The replaced version is kept and can be opened as a new name
    const vs = await (await page.request.get(B + '/api/projects/My%20Song/versions')).json();
    ok('The replaced version was kept', vs.versions.length === 1, JSON.stringify(vs.versions));
    const old = await (await page.request.get(B + '/api/projects/My%20Song/versions/' + vs.versions[0].id)).json();
    ok('...with the old tempo in it', old.data.bpm === 140);
    ok('Versions are not listed as tracks', (await list()).join() === 'My Song,My Song 2');

    await page.click('#openBtn');
    await page.waitForSelector('#projList .projrow');
    await page.locator('#projList .projrow', { hasText: 'My Song' }).first().locator('button[title="Older versions of this track"]').click();
    await page.locator('#trackMenu .menuitem').first().click();
    await page.waitForTimeout(500);
    ok('Open → ⟲ opens the old version under a new name', (await nameBox()) === 'My Song older' && (await page.evaluate(() => Project.bpm())) === 140, await nameBox());
    ok('...and the newer one is untouched', (await bpmOf('My Song')) === 99);

    // an unchanged re-save adds no extra version
    await page.fill('#projName', 'My Song 2');
    answer = true;
    await page.click('#saveBtn'); await page.waitForTimeout(500);
    const count = async () => (await (await page.request.get(B + '/api/projects/My%20Song%202/versions')).json()).versions.length;
    const afterFirst = await count();
    await page.click('#saveBtn'); await page.waitForTimeout(500);
    ok('Saving again with no change keeps no extra version', (await count()) === afterFirst, afterFirst + ' -> ' + await count());

    // starting something new forgets the open track's name
    await page.evaluate(() => StartScreen.choose('trap'));
    await page.fill('#projName', 'My Song');
    dialogs = []; answer = false;
    await page.click('#saveBtn'); await page.waitForTimeout(400);
    ok('A new song named like an old one asks before replacing it', dialogs.some(d => /already saved/.test(d)));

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
