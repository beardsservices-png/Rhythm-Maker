// long-audio.test.js — a long recording can live in a saved track: kept as the MP3 it came as
// (not a 10x bigger WAV), not re-sent on every Save, and long enough sections / clips.
//   npm install --no-save playwright ; needs ffmpeg
//   node tests/long-audio.test.js        (starts its own server)

const { chromium } = require('playwright');
const { spawn, execFileSync } = require('child_process');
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
  const mp3 = path.join(dir, 'long.mp3');
  // 5 minutes of stereo sound: ~52 MB as a WAV, ~2-4 MB as an MP3
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=300', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=300',
    '-filter_complex', '[0][1]amerge=inputs=2', '-ac', '2', '-ar', '44100', '-b:a', '96k', mp3]);
  const mp3Bytes = fs.statSync(mp3).size;
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')],
    { env: Object.assign({}, process.env, { PORT: '5305', DATA_DIR: dir, APP_PASSWORD: '' }), stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 700));
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox']
  });
  const B = 'http://127.0.0.1:5305';
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.accept(d.type() === 'prompt' ? 'Long Copy' : undefined));
    let audioPosts = 0;
    page.on('request', r => { if (r.method() === 'POST' && /\/audio\//.test(r.url())) audioPosts++; });
    await page.goto(B + '/studio.html');
    await page.waitForSelector('.ss-tpl');
    await page.evaluate(() => { StartScreen.choose('blank'); Project.setBpm(60); });
    await page.waitForTimeout(200);

    // upload the long MP3 as an audio track
    await page.setInputFiles('#audioUpload', mp3);
    await page.waitForFunction(() => Project.tracks().some(t => t.kind === 'audio'), null, { timeout: 20000 });
    const info = await page.evaluate(() => { const t = Project.tracks().find(x => x.kind === 'audio'); const b = Project.getAudio(t.audioId); return { bars: t.bars, dur: b.duration, name: t.name }; });
    ok('A 5-minute clip becomes one audio track', Math.abs(info.dur - 300) < 2, JSON.stringify(info));
    ok('...looping over ~75 bars at 60 BPM, not cut at 64', info.bars >= 74 && info.bars <= 76, String(info.bars));

    // long sections are allowed
    const sec = await page.evaluate((bars) => { const s = Project.sections()[0]; Project.setSectionBars(s.id, bars); return Project.sections()[0].bars; }, info.bars);
    ok('A section can be as long as the clip', sec === info.bars, String(sec));

    // save it
    await page.fill('#projName', 'Long One');
    audioPosts = 0;
    await page.click('#saveBtn');
    await page.waitForTimeout(2500);
    ok('Saved without an error', !/could not/i.test(await page.textContent('#msg').catch(() => '')) );
    const stored = await page.request.get(B + '/api/projects/Long%20One/audio/1');
    const storedBuf = await stored.body();
    ok('The server kept the MP3 as it came (not a WAV)', stored.status() === 200 && storedBuf.length === mp3Bytes && /mpeg/.test(stored.headers()['content-type']), `${storedBuf.length} vs ${mp3Bytes} bytes, ${stored.headers()['content-type']}`);
    ok('...a fraction of the 50 MB a WAV would be', storedBuf.length < 8 * 1024 * 1024);
    ok('One audio upload', audioPosts === 1, String(audioPosts));

    // saving again with no new audio does not send it again
    audioPosts = 0;
    await page.click('#saveBtn');
    await page.waitForTimeout(800);
    ok('Saving again does not re-send the recording', audioPosts === 0, String(audioPosts));

    // open it again from the server
    await page.evaluate(() => StartScreen.choose('blank'));
    await page.evaluate(async () => { await window.__bhsLoad('Long One'); });
    const back = await page.evaluate(() => { const t = Project.tracks().find(x => x.kind === 'audio'); const b = t && Project.getAudio(t.audioId); return b ? { dur: b.duration, bars: t.bars } : null; });
    ok('It opens again and plays the full length', back && Math.abs(back.dur - 300) < 2, JSON.stringify(back));

    // Save as… a copy sends the original bytes under the new name
    audioPosts = 0;
    await page.click('#saveAsBtn');
    await page.waitForTimeout(2500);
    const copy = await page.request.get(B + '/api/projects/Long%20Copy/audio/1');
    ok('A copy gets its own audio, still the small MP3', copy.status() === 200 && (await copy.body()).length === mp3Bytes && audioPosts === 1, `posts ${audioPosts}`);

    // a short recorded take (no original) is still sent as a WAV
    await page.evaluate(() => {
      const ac = App.ensureAudio(); const b = ac.createBuffer(1, 44100, 44100); b.getChannelData(0).fill(0.1);
      window.__bhsAddAudioTrack(b, 1, 'Take');
    });
    audioPosts = 0;
    await page.click('#saveBtn');
    await page.waitForTimeout(1200);
    const takeId = await page.evaluate(() => Project.tracks().filter(t => t.kind === 'audio').pop().audioId);
    const takeBuf = await (await page.request.get(`${B}/api/projects/Long%20Copy/audio/${takeId}`)).body();
    ok('A recorded take (no original file) is still saved as WAV', takeBuf.slice(0, 4).toString() === 'RIFF' && audioPosts === 1, takeBuf.slice(0, 4).toString());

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
