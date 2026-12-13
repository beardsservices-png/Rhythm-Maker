// clip-tempo.test.js — "Keep in time": an audio clip made at one tempo stays on the beat when the song's tempo
// changes (stretched, pitch kept); a clip without it plays as before.
//   npm install --no-save playwright
//   node tests/clip-tempo.test.js        (starts its own server)

const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Stretch = require('../public/js/engine/stretch.js');

let pass = 0, fail = 0;
const ok = (n, c, extra = '') => {
  if (c) { pass++; console.log('  PASS  ' + n + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('  FAIL  ' + n + '  ' + extra); }
};

// A 4-bar loop at 150 BPM: a quiet 440 Hz tone and a sharp click on every beat. 16-bit WAV, stereo.
function loopWav(bpm, bars) {
  const sr = 44100, beat = 60 / bpm, len = Math.round(bars * 4 * beat * sr);
  const x = new Float32Array(len);
  for (let i = 0; i < len; i++) x[i] = 0.2 * Math.sin(2 * Math.PI * 440 * i / sr);
  for (let b = 0; b < bars * 4; b++) {
    const s = Math.round(b * beat * sr);
    for (let i = 0; i < 300 && s + i < len; i++) x[s + i] += 0.75 * Math.exp(-i / 40) * (i % 2 ? 1 : -1);
  }
  const buf = Buffer.alloc(44 + len * 4);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + len * 4, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22); buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(len * 4, 40);
  for (let i = 0; i < len; i++) { const v = Math.max(-1, Math.min(1, x[i])) * 32767 | 0; buf.writeInt16LE(v, 44 + i * 4); buf.writeInt16LE(v, 46 + i * 4); }
  return buf;
}

function project(withTempo) {
  const t = { id: 't1', kind: 'audio', name: 'Loop', bars: 4, live: 0, pending: null, edit: 0, audioId: 1, gain: 1 };
  if (withTempo) t.bpm = 150;
  return { version: 3, bpm: 150, mode: 'song', kit: 'trap', swing: 0, key: null, tracks: [t],
    sections: [{ id: 's2', name: 'Loop', bars: 4, solo: [], cells: { t1: [0, 0, 0, 0] } }], nextId: 3, nextAudioId: 2 };
}

(async () => {
  // ── the stretch itself, no browser ──
  console.log('Stretch');
  {
    const sr = 44100, n = Math.round(6.4 * sr);
    const sine = new Float32Array(n).map((_, i) => 0.3 * Math.sin(2 * Math.PI * 440 * i / sr));
    for (const f of [150 / 135, 150 / 200]) {
      const [o] = Stretch.samples([sine], f);
      let zc = 0; for (let i = 1; i < o.length; i++) if ((o[i - 1] < 0) !== (o[i] < 0)) zc++;
      const hz = zc / 2 / (o.length / sr);
      ok(`x${f.toFixed(3)}: right length, same pitch`, o.length === Math.round(n * f) && Math.abs(hz - 440) < 2, `${(o.length / sr).toFixed(3)} s, ${hz.toFixed(1)} Hz`);
    }
    const [same] = Stretch.samples([sine], 1);
    ok('x1 leaves it alone', same.every((v, i) => v === sine[i]));
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-'));
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')],
    { env: Object.assign({}, process.env, { PORT: '5307', DATA_DIR: dir, APP_PASSWORD: '' }), stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 700));
  const B = 'http://127.0.0.1:5307';
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox']
  });
  try {
    const wav = loopWav(150, 4);
    for (const [name, withTempo] of [['kept', true], ['plain', false]]) {
      await fetch(`${B}/api/projects/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: project(withTempo) }) });
      await fetch(`${B}/api/projects/${name}/audio/1`, { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: wav });
    }
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(B + '/studio.html');
    await page.waitForFunction(() => window.__bhsLoad && typeof Project !== 'undefined');

    // Render the song and find each beat's click: where it lands, and whether it is there at all.
    const beats = (bpm) => page.evaluate(async (bpm) => {
      Project.setBpm(bpm);
      await new Promise(r => setTimeout(r, 400));
      for (let i = 0; i < 100 && window.__bhsTune.pending(); i++) await new Promise(r => setTimeout(r, 50));
      const { rendered } = await window.__bhsRender(4, { master: false });
      const x = rendered.getChannelData(0), sr = rendered.sampleRate, beat = 60 / bpm, out = [];
      for (let b = 0; b < 16; b++) {
        const c = Math.round(b * beat * sr); let best = 0, at = c;
        for (let i = Math.max(0, c - 0.06 * sr); i < Math.min(x.length, c + 0.06 * sr); i++) { const v = Math.abs(x[i]); if (v > best) { best = v; at = i; } }
        out.push({ ms: Math.round((at - c) / sr * 1000), peak: +best.toFixed(3) });
      }
      return out;
    }, bpm);

    console.log('Keep in time (clip made at 150 BPM)');
    await page.evaluate(() => window.__bhsLoad('kept'));
    ok('Saved with its tempo', await page.evaluate(() => Project.tracks()[0].bpm === 150));
    for (const bpm of [135, 200, 150]) {
      const r = await beats(bpm);
      const worst = Math.max(...r.map(b => Math.abs(b.ms)));
      const quiet = r.filter(b => b.peak < 0.4).length;
      ok(`At ${bpm} BPM all 16 beats click, on time`, worst <= 10 && quiet === 0, `worst ${worst} ms, missing ${quiet}`);
    }
    ok('Back at its own tempo it plays the take itself', await page.evaluate(() => Project.playbackAudio(Project.tracks()[0]) === Project.getAudio(1)));

    console.log('A clip without it plays as before');
    await page.evaluate(() => window.__bhsLoad('plain'));
    {
      const r = await beats(135);
      // Unstretched, its clicks come every 0.4 s instead of 0.444 s: late beats drift off, the last ones are past the end.
      ok('At 135 BPM it is not stretched (drifts, as it always did)', r.slice(8).some(b => Math.abs(b.ms) > 25 || b.peak < 0.4));
      ok('It plays the take itself', await page.evaluate(() => Project.playbackAudio(Project.tracks()[0]) === Project.getAudio(1)));
    }

    console.log('The control');
    await page.evaluate(() => { if (StartScreen.isOpen()) StartScreen.hide(); Project.setBpm(120); App.select('t1'); });
    await page.waitForSelector('.keeptime input[type=checkbox]');
    await page.check('.keeptime input[type=checkbox]');
    ok('Ticking Keep in time takes the song\'s tempo', await page.evaluate(() => Project.tracks()[0].bpm === 120));
    await page.waitForSelector('.keeptime input[type=number]');
    await page.fill('.keeptime input[type=number]', '150');
    await page.dispatchEvent('.keeptime input[type=number]', 'change');
    ok('Its tempo can be typed', await page.evaluate(() => Project.tracks()[0].bpm === 150));
    await page.waitForFunction(() => !window.__bhsTune.pending());
    ok('The info line says it is kept in time', /Kept in time: made at 150 BPM/.test(await page.textContent('body')));
    await page.uncheck('.keeptime input[type=checkbox]');
    ok('Unticking turns it off', await page.evaluate(() => Project.tracks()[0].bpm === undefined));
    ok('No page errors', errors.length === 0, errors.join(' | '));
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
