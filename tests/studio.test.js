// studio.test.js — BHS Studio, verified in a real browser.
//
// Covers the redesign end to end: the per-track song sections (letters, bar
// mutes, solo), pattern lengths, instruments and kits, the dock (keys, pads,
// knobs, "Write notes"), recording a take, uploads with a waveform, export,
// save/load (including projects saved by the old studio), Ask Claude's action
// apply, and the MIDI keyboard. Only the USB layer of MIDI is faked; every
// byte after that goes through the real parser and routing.
//
// Run it:
//   npm install --no-save playwright      (test only — not a project dependency)
//   PORT=5199 DATA_DIR=/tmp/bhs node server.js &
//   node tests/studio.test.js
//
// If Chromium isn't where executablePath points, set CHROME_PATH.

const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const BASE = 'http://127.0.0.1:' + (process.env.PORT || 5199);
const URL = BASE + '/studio.html';

let pass = 0, fail = 0;
const ok = (n, c, extra = '') => {
  if (c) { pass++; console.log('  PASS  ' + n + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('  FAIL  ' + n + '  ' + extra); }
};

const FAKE_MIDI = () => {
  class FakeInput {
    constructor(id, name) { this.id = id; this.name = name; this.manufacturer = 'TestCo'; this.state = 'connected'; this.onmidimessage = null; }
    send(bytes) { if (this.onmidimessage) this.onmidimessage({ data: new Uint8Array(bytes), timeStamp: performance.now() }); }
  }
  const inputs = new Map();
  inputs.set('in1', new FakeInput('in1', 'Fake Keys 49'));
  const access = { inputs, outputs: new Map(), onstatechange: null };
  navigator.requestMIDIAccess = async () => access;
  window.__send = (bytes) => inputs.get('in1').send(bytes);
};

/** A 1.5-second 220 Hz sine, as a 16-bit mono WAV, for the upload test. */
function sineWav(file) {
  const rate = 44100, n = Math.floor(rate * 1.5);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 220 * i / rate) * 12000), 44 + i * 2);
  fs.writeFileSync(file, buf);
  return buf;
}

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
    args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox']
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.addInitScript(FAKE_MIDI);
  await page.goto(URL, { waitUntil: 'load' });
  await page.waitForTimeout(500);
  ok('start screen greets you with templates', await page.evaluate(() =>
    StartScreen.isOpen() && document.querySelectorAll('.ss-tpl').length === Templates.list().length + 1));
  await page.evaluate(() => StartScreen.choose('demo'));
  await page.waitForTimeout(150);

  // A recorder for what the sequencer plays, run offline so it's exact.
  const helpers = () => page.evaluate(() => {
    window.__events = (songMode, bars) => {
      const ev = [];
      const ac = new OfflineAudioContext(1, 4410, 44100);
      const sink = ac.createGain();
      const hit = DrumKits.hit, note = Instruments.noteOn;
      DrumKits.hit = (a, d, sound, when, vel) => { ev.push({ kind: 'drum', role: sound.role, kit: sound.kit, t: when, vel }); };
      Instruments.noteOn = (a, d, id, midi, vel, when) => { ev.push({ kind: 'note', id, midi, vel, t: when }); return note(a, d, id, midi, vel, when); };
      try {
        const p = Sequencer.createPlayer({ ac, out: () => sink });
        const stepDur = 0.1;
        for (let s = 0; s < bars * 16; s++) p.step({ time: s * stepDur, bar: Math.floor(s / 16), stepInBar: s % 16, stepDur, songMode });
      } finally { DrumKits.hit = hit; Instruments.noteOn = note; }
      return ev.map(e => Object.assign(e, { bar: Math.floor(Math.round(e.t / 0.1) / 16), step: Math.round(e.t / 0.1) % 16 }));
    };
    window.__track = (name) => Project.tracks().find(t => t.name === name);
  });
  await helpers();

  // ────────────────────────────────────────────────────────────────
  console.log('\n1. Layout — the page scrolls, nothing scrolls inside a box');
  const lay = await page.evaluate(() => {
    const sc = document.getElementById('arrangeScroll');
    const dg = document.querySelector('.drumgrid');
    const inView = (sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.top < innerHeight; };
    return {
      timelineRows: document.querySelectorAll('.tl-row.track').length,
      timelineNoVScroll: sc.scrollHeight <= sc.clientHeight + 2,
      drumRows: document.querySelectorAll('.drow:not(.vrow)').length,
      drumNoVScroll: dg.scrollHeight <= dg.clientHeight + 2,
      dock: inView('#keyboard') && inView('#knobs') && inView('#playBtn')
    };
  });
  ok('timeline shows every instrument with no scrolling inside it', lay.timelineRows === 8 && lay.timelineNoVScroll, JSON.stringify(lay));
  ok('drum machine shows every lane with no scrolling inside it', lay.drumRows === 6 && lay.drumNoVScroll, JSON.stringify(lay));
  ok('transport and the keyboard dock with its knobs are always on screen', lay.dock);
  ok('demo song has 8 tracks and 4 sections',
     await page.evaluate(() => Project.tracks().length === 8 && Project.sections().length === 4));

  // ────────────────────────────────────────────────────────────────
  console.log('\n2. Song mode — each instrument has its own letter, bar mutes and solo per section');
  let ev = await page.evaluate(() => window.__events(true, 24));
  const of = (role, f) => ev.filter(e => e.kind === 'drum' && e.role === role && (!f || f(e)));
  ok('intro: hats sit out bars 1–2 and come in on bar 3', of('hat', e => e.bar < 2).length === 0 && of('hat', e => e.bar >= 2 && e.bar < 4).length > 0);
  ok('intro: no kick', of('kick', e => e.bar < 4).length === 0);
  ok('verse plays kick A (no hit on step 15)', of('kick', e => e.bar >= 4 && e.bar < 12 && e.step === 14).length === 0 && of('kick', e => e.bar >= 4 && e.bar < 12).length > 0);
  ok('hook plays kick B (hit on step 15)', of('kick', e => e.bar >= 12 && e.bar < 20 && e.step === 14).length === 8);
  ok('clap only in the hook', of('clap', e => e.bar < 12 || e.bar >= 20).length === 0 && of('clap', e => e.bar >= 12 && e.bar < 20).length > 0);
  const n808 = (b) => ev.filter(e => e.kind === 'note' && e.id === '808' && e.bar === b).length;
  ok('808 drops out for the last bar of the hook only', n808(18) > 0 && n808(19) === 0, `bar18=${n808(18)} bar19=${n808(19)}`);
  const keysBar = (b) => ev.filter(e => e.kind === 'note' && e.id === 'epiano' && e.bar === b).map(e => e.midi).sort();
  ok('2-bar keys pattern: Cm on its first bar, Ab on its second', keysBar(4).join() === '60,63,67' && keysBar(5).join() === '56,60,63', keysBar(4) + ' / ' + keysBar(5));

  await page.evaluate(() => { const v = Project.sections()[1]; Project.toggleSolo(v.id, window.__track('Snare').id); });
  ev = await page.evaluate(() => window.__events(true, 24));
  const verse = ev.filter(e => e.bar >= 4 && e.bar < 12);
  ok('solo in the verse: only the snare plays there', verse.length > 0 && verse.every(e => e.kind === 'drum' && e.role === 'snare'));
  ok('…and the hook is untouched by that solo', ev.some(e => e.bar >= 12 && e.bar < 20 && e.role === 'kick'));
  await page.evaluate(() => { const v = Project.sections()[1]; Project.toggleSolo(v.id, window.__track('Snare').id); });

  await page.evaluate(() => { const v = Project.sections()[1]; const id = window.__track('Snare').id; Project.toggleBarMute(v.id, id, 2); Project.toggleBarMute(v.id, id, 3); });
  ev = await page.evaluate(() => window.__events(true, 24));
  ok('snare muted for 2 bars of the verse, then continues', of('snare', e => e.bar === 6 || e.bar === 7).length === 0 && of('snare', e => e.bar === 8).length > 0);
  await page.evaluate(() => { const v = Project.sections()[1]; const id = window.__track('Snare').id; Project.toggleBarMute(v.id, id, 2); Project.toggleBarMute(v.id, id, 3); });

  // ────────────────────────────────────────────────────────────────
  console.log('\n3. The timeline — draw, click, move, stretch, copy, paste, delete');
  const laneXY = async (name, bar) => page.evaluate(([n, b]) => {
    const t = window.__track(n);
    const lane = document.querySelector(`.tl-lane[data-track="${t.id}"]`);
    lane.scrollIntoView({ block: 'center', inline: 'nearest' });
    const BAR = parseFloat(getComputedStyle(document.body).getPropertyValue('--bar'));
    const sc = document.getElementById('arrangeScroll');
    const r0 = lane.getBoundingClientRect();
    const want = r0.left + (b + 0.5) * BAR;
    if (want > sc.getBoundingClientRect().right - 20) sc.scrollLeft += want - sc.getBoundingClientRect().right + 200;
    const r = lane.getBoundingClientRect();
    return { x: r.left + (b + 0.5) * BAR, y: r.top + r.height / 2, BAR };
  }, [name, bar]);
  const drag = async (from, to) => { await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x, to.y, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(60); };
  const runsOf = (name) => page.evaluate((n) => JSON.stringify(Project.runs(window.__track(n).id).map(r => ({ start: r.start, len: r.len, v: r.v }))), name);
  ok('clap is silent in the verse to start', await page.evaluate(() => Project.runs(window.__track('Clap').id).every(r => r.start >= 12)));
  await drag(await laneXY('Clap', 4), await laneXY('Clap', 7));
  ok('dragging on an empty row draws a block (bars 5–8)', (await runsOf('Clap')).startsWith('[{"start":4,"len":4,"v":0}'), await runsOf('Clap'));
  let p0 = await laneXY('Clap', 5);
  await page.mouse.click(p0.x, p0.y);
  await page.waitForTimeout(80);
  ok('clicking a block selects it and opens that instrument in the editor',
     await page.evaluate(() => window.__bhsTimeline.sel() && window.__bhsTimeline.sel().start === 4 && App.selected() === window.__track('Clap').id &&
       document.querySelector('#editorTitle select').value === window.__track('Clap').id));
  await drag(await laneXY('Clap', 5), await laneXY('Clap', 9));
  ok('dragging a block moves it (now bars 9–12)', (await runsOf('Clap')).startsWith('[{"start":8,"len":4,"v":0}'), await runsOf('Clap'));
  const edge = await page.evaluate(() => { const c = document.querySelector(`.tl-lane[data-track="${window.__track('Clap').id}"] .clip.selected .clip-edge.r`); const r = c.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  const BARW = (await laneXY('Clap', 0)).BAR;
  await drag(edge, { x: edge.x + BARW * 2, y: edge.y });
  ok('dragging its right edge stretches it (bars 9–14)', await page.evaluate(() => { const r = Project.runs(window.__track('Clap').id)[0]; return r.start === 8 && r.len === 6; }), await runsOf('Clap'));
  await page.keyboard.press('Control+c');
  p0 = await laneXY('Clap', 24);
  await page.mouse.click(p0.x, p0.y);
  await page.keyboard.press('Control+v');
  await page.waitForTimeout(80);
  ok('copy, click a spot, paste — lands there', await page.evaluate(() => Project.runs(window.__track('Clap').id).some(r => r.start === 24 && r.len === 6)), await runsOf('Clap'));
  await page.keyboard.press('Control+d');
  await page.waitForTimeout(80);
  ok('Ctrl+D duplicates it right after itself, growing the song if needed', await page.evaluate(() =>
    [30, 35].every(b => Project.cellAt(window.__track('Clap').id, b) === 0) && Project.songBars() >= 36), await runsOf('Clap'));
  await page.keyboard.press('Delete');
  await page.waitForTimeout(80);
  ok('Delete removes the selected block', await page.evaluate(() =>
    Project.cellAt(window.__track('Clap').id, 30) === -1 && Project.cellAt(window.__track('Clap').id, 29) === 0), await runsOf('Clap'));
  await page.click('.tl-lane[data-track] .clip.v0 >> nth=0');
  await page.click('.clipbar .lbtn:has-text("C")');
  ok('the toolbar changes which pattern a block plays', await page.evaluate(() => { const s = window.__bhsTimeline.sel(); return Project.cellAt(s.track, s.start) === 2; }));
  await page.evaluate(() => { Project.setMode('pattern'); });
  await page.click('.barnum[data-bar="12"]');
  await page.waitForTimeout(300);
  ok('clicking a bar number plays the song from that bar', await page.evaluate(() => Project.mode() === 'song' && Transport.isPlaying && Transport.getState().position.bar >= 12));
  await page.click('#playBtn');
  await page.evaluate(() => Project.reset());
  const nSec = await page.evaluate(() => Project.sections().length);
  await page.click('#addSectionBtn');
  ok('+ Section adds a section at the end', await page.evaluate((n) => Project.sections().length === n + 1, nSec));
  await page.evaluate(() => Project.reset());

  // ────────────────────────────────────────────────────────────────
  console.log('\n4. Loop-parts mode and live switching');
  ev = await page.evaluate(() => { Project.setMode('pattern'); Project.setAllLive(0); return window.__events(false, 2); });
  ok('loop mode plays every track\'s live letter', of('kick', e => e.bar === 0).map(e => e.step).join() === '0,6,10');
  await page.evaluate(() => Project.setLive(window.__track('Kick').id, 1));
  ev = await page.evaluate(() => window.__events(false, 1));
  ok('switching the kick to B adds its step-15 hit', of('kick').map(e => e.step).join() === '0,6,10,14');
  await page.evaluate(() => Project.setLive(window.__track('Kick').id, 0));

  // ────────────────────────────────────────────────────────────────
  console.log('\n5. Drum machine editor + kits');
  await page.evaluate(() => App.select(window.__track('Kick').id));
  await page.waitForTimeout(50);
  await page.click('.drow[data-id="t1"] .dcell[data-step="3"]');
  ok('clicking a step adds a kick hit', await page.evaluate(() => Project.stepInfo(Project.pattern('t1', 0)[3]).level === 2));
  await page.click('.drow[data-id="t1"] .dcell[data-step="3"]');
  ok('clicking it again removes it', await page.evaluate(() => Project.pattern('t1', 0)[3] === false));
  await page.selectOption('.ed-head select', 'boombap');
  ok('changing the kit re-voices every drum lane', await page.evaluate(() => Project.tracks().filter(t => t.kind === 'drum').every(t => t.sound.kit === 'boombap')));
  await page.selectOption('.drow[data-id="t2"] .lane-sound', 'house|snare');
  ok('one lane can borrow a sound from another kit', await page.evaluate(() => window.__track('Snare').sound.kit === 'house'));
  ev = await page.evaluate(() => window.__events(false, 1));
  ok('the sequencer uses the lane\'s own kit', ev.some(e => e.role === 'snare' && e.kit === 'house') && ev.some(e => e.role === 'kick' && e.kit === 'boombap'));
  const rendered = await page.evaluate(async () => {
    const ac = new OfflineAudioContext(1, 22050, 44100);
    const out = [];
    for (const kit of DrumKits.KIT_ORDER) for (const r of DrumKits.ROLES) {
      DrumKits.hit(ac, ac.destination, { kit, role: r.id }, 0, 1);
    }
    const b = await ac.startRendering();
    let peak = 0; b.getChannelData(0).forEach(v => { peak = Math.max(peak, Math.abs(v)); });
    return { peak, kits: DrumKits.KIT_ORDER.length };
  });
  ok('every kit × every drum sound renders audio', rendered.peak > 0.05, `peak ${rendered.peak.toFixed(2)}, ${rendered.kits} kits`);

  // ────────────────────────────────────────────────────────────────
  console.log('\n6. Instruments — add one, play it, write notes in the piano roll');
  const instPeaks = await page.evaluate(async () => {
    const out = {};
    for (const i of Instruments.list()) {
      const ac = new OfflineAudioContext(1, 44100, 44100);
      const h = Instruments.noteOn(ac, ac.destination, i.id, i.id === '808' || Instruments.isKit(i.id) ? 36 : 60, 0.9, 0.01);
      h.release(0.5);
      const b = await ac.startRendering();
      let p = 0; b.getChannelData(0).forEach(v => { p = Math.max(p, Math.abs(v)); });
      out[i.id] = +p.toFixed(3);
    }
    return out;
  });
  ok('all ' + Object.keys(instPeaks).length + ' instruments make sound', Object.values(instPeaks).every(p => p > 0.02), JSON.stringify(instPeaks));
  await page.click('#addTrackBtn');
  await page.click('#addMenu .menuitem:has-text("Synth orchestra")');
  await page.click('#addMenu .menuitem:has-text("Synth Strings")');
  await page.waitForTimeout(100);
  ok('Strings track added and selected', await page.evaluate(() => { const t = Project.track(App.selected()); return t && t.instrument === 'strings'; }));
  ok('…it has a mixer strip', await page.evaluate(() => !!Mixer.get(App.selected())));
  ok('…and the on-screen keys now play it', await page.evaluate(() => Keys.target() === App.selected()));
  ok('…with its own knobs in the dock', (await page.textContent('#knobs')).includes('Vibrato'));
  await page.evaluate(() => { window.__played = []; const o = Instruments.noteOn; Instruments.noteOn = function (...a) { window.__played.push(a[2] + ':' + a[3]); return o.apply(this, a); }; window.__restore = () => { Instruments.noteOn = o; }; });
  // Home row (the default): A S D F + J K L ; are the eight notes of the song's key.
  await page.evaluate(() => { try { localStorage.removeItem('bhs.studio.keysLayout'); } catch (e) {} });
  ok('the computer keyboard starts on the home row', await page.evaluate(() => Keys.layout() === 'home'));
  await page.evaluate(() => Project.setKey({ root: 9, scale: 'minor' }));     // A minor
  for (const k of ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon']) {
    await page.keyboard.down(k); await page.waitForTimeout(25); await page.keyboard.up(k);
  }
  const home = await page.evaluate(() => window.__played.filter(p => p.startsWith('strings:')).map(p => +p.split(':')[1]));
  const steps = home.slice(1).map((m, i) => m - home[i]);
  ok('home row plays the 8 notes of the key, root to octave (A minor: A B C D E F G A)',
     home.length === 8 && home[0] % 12 === 9 && steps.join() === '2,1,2,2,1,2,2', home.join());
  ok('…and the eight keys are marked on the on-screen keyboard', await page.evaluate(() => document.querySelectorAll('#keyboard .key.mapped').length === 8));
  await page.evaluate(() => { window.__played = []; });
  await page.keyboard.down('KeyG'); await page.keyboard.up('KeyG');
  ok('…keys off the home row stay silent', await page.evaluate(() => window.__played.length === 0));
  await page.selectOption('#keysLayout', 'piano');
  await page.keyboard.down('KeyQ'); await page.waitForTimeout(40); await page.keyboard.up('KeyQ');
  ok('"Keys: full piano" brings back the old layout (Q plays)', await page.evaluate(() => window.__played.some(p => p.startsWith('strings:'))), await page.evaluate(() => window.__played.join()));
  await page.selectOption('#keysLayout', 'home');
  await page.evaluate(() => { Project.setKey(null); window.__restore(); });
  // piano roll: click empty to add, drag to lengthen
  const lane = await page.evaluate(() => { const r = document.querySelector('.roll-lane').getBoundingClientRect(); return { x: r.x, y: r.y }; });
  const cw = await page.evaluate(() => parseFloat(document.querySelector('.roll-inner').style.getPropertyValue('--cw')));
  await page.evaluate(() => { document.querySelector('.roll-lane').scrollIntoView({ block: 'start' }); window.scrollBy(0, -60); });
  const lane2 = await page.evaluate(() => { const r = document.querySelector('.roll-lane').getBoundingClientRect(); return { x: r.x, y: r.y }; });
  await page.mouse.move(lane2.x + cw * 2 + 3, lane2.y + 14 * 3 + 5);
  await page.mouse.down();
  await page.mouse.move(lane2.x + cw * 9 + 3, lane2.y + 14 * 3 + 5, { steps: 5 });
  await page.mouse.up();
  const notes = await page.evaluate(() => Project.pattern(App.selected(), 0));
  ok('click-drag in the piano roll adds a note from step 3 to step 10', notes.length === 1 && notes[0].s === 2 && notes[0].l === 8, JSON.stringify(notes));
  const noteBox = await page.evaluate(() => { const r = document.querySelector('.rnote').getBoundingClientRect(); return { x: r.x + 6, y: r.y + 5 }; });
  await page.mouse.click(noteBox.x, noteBox.y);
  ok('clicking the note deletes it', await page.evaluate(() => Project.pattern(App.selected(), 0).length === 0));
  await page.selectOption('#keysSound', 'flute');
  ok('the dock\'s Sound box changes the instrument', await page.evaluate(() => Project.track(App.selected()).instrument === 'flute'));

  // ────────────────────────────────────────────────────────────────
  console.log('\n7. Drum pads, and "Write notes" while it plays');
  await page.selectOption('#keysTarget', 'drums');
  ok('pads mode shows one pad per drum lane',
     await page.evaluate(() => document.querySelectorAll('.pad').length === Project.tracks().filter(t => t.kind === 'drum').length));
  await page.evaluate(() => { window.__hits = []; const o = DrumKits.hit; DrumKits.hit = function (...a) { window.__hits.push(a[2].role); return o.apply(this, a); }; window.__restore = () => { DrumKits.hit = o; }; });
  await page.click('.pad >> nth=1');
  ok('tapping a pad plays that drum', await page.evaluate(() => window.__hits.includes('snare')));
  await page.evaluate(() => window.__restore());

  await page.evaluate(() => { const k = window.__track('Keys'); Keys.setTarget(k.id); Project.setMode('pattern'); Project.clearPattern(k.id, 2); Project.setLive(k.id, 2); });
  await page.click('#recNotes');
  await page.click('#playBtn');
  await page.waitForTimeout(700);
  await page.evaluate(() => Keys.noteOn(72, 0.8));
  await page.waitForTimeout(450);
  await page.evaluate(() => Keys.noteOff(72));
  await page.waitForTimeout(100);
  const written = await page.evaluate(() => Project.pattern(window.__track('Keys').id, 2));
  ok('a note played while it runs is written into the pattern, snapped to the grid',
     written.length === 1 && written[0].m === 72 && written[0].l >= 2 && written[0].l <= 4, JSON.stringify(written));
  await page.click('#recNotes');

  // ────────────────────────────────────────────────────────────────
  console.log('\n8. Record a take from what I play — becomes an audio track');
  await page.selectOption('#recBars', '1');
  await page.selectOption('#recSource', 'keys');
  const before = await page.evaluate(() => Project.tracks().length);
  await page.click('#recBtn');
  const holdNotes = page.evaluate(async () => {
    for (let i = 0; i < 8; i++) { Keys.noteOn(60 + (i % 3) * 4, 0.9); await new Promise(r => setTimeout(r, 200)); Keys.noteOff(60 + (i % 3) * 4); }
  });
  await page.waitForFunction((n) => Project.tracks().length > n, before, { timeout: 12000 }).catch(() => {});
  await holdNotes;
  const take = await page.evaluate(() => {
    const t = Project.tracks()[Project.tracks().length - 1];
    const b = t.kind === 'audio' ? Project.getAudio(t.audioId) : null;
    let rms = 0; if (b) { const d = b.getChannelData(0); for (let i = 0; i < d.length; i++) rms += d[i] * d[i]; rms = Math.sqrt(rms / d.length); }
    const st = Transport.getState();
    return { name: t.name, kind: t.kind, bars: t.bars, rms, dur: b && b.duration, barSec: st.secondsPerStep * 16, live: t.live };
  });
  ok('a "Take" audio track appears after 1 bar', take.kind === 'audio' && /^Take/.test(take.name) && take.bars === 1, JSON.stringify(take));
  ok('…its length is exactly one bar', take.dur && Math.abs(take.dur - take.barSec) < 0.01, `${take.dur && take.dur.toFixed(3)}s vs ${take.barSec.toFixed(3)}s`);
  ok('…and it captured the playing (not silence)', take.rms > 0.005, 'rms ' + (take.rms || 0).toFixed(4));
  ok('…and it shows a waveform', await page.evaluate(() => {
    const c = document.querySelector('.wave canvas'); if (!c) return false;
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let amber = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 180 && d[i + 1] > 110 && d[i + 2] < 100) amber++;
    return amber > 200;
  }));

  await page.selectOption('#recSource', 'mix');
  const before2 = await page.evaluate(() => Project.tracks().length);
  await page.click('#recBtn');
  await page.waitForFunction((n) => Project.tracks().length > n, before2, { timeout: 12000 }).catch(() => {});
  const bounce = await page.evaluate(() => { const t = Project.tracks()[Project.tracks().length - 1]; const b = Project.getAudio(t.audioId);
    let rms = 0; if (b) { const d = b.getChannelData(0); for (let i = 0; i < d.length; i++) rms += d[i] * d[i]; rms = Math.sqrt(rms / d.length); }
    return { name: t.name, live: t.live, rms, status: document.getElementById('status').textContent }; });
  ok('whole-mix bounce records the beat', /^Bounce/.test(bounce.name) && bounce.rms > 0.005, JSON.stringify(bounce));
  ok('…and starts switched off so it doesn\'t double up', bounce.live === -1);
  await page.click('#playBtn');

  // ────────────────────────────────────────────────────────────────
  console.log('\n9. Upload an audio file');
  const wavPath = path.join(os.tmpdir(), 'bhs-sine.wav');
  sineWav(wavPath);
  await page.setInputFiles('#audioUpload', wavPath);
  await page.waitForFunction(() => Project.tracks().some(t => t.name === 'bhs-sine'), null, { timeout: 5000 }).catch(() => {});
  const up = await page.evaluate(() => { const t = Project.tracks().find(t => t.name === 'bhs-sine'); return t && { bars: t.bars, has: !!Project.getAudio(t.audioId) }; });
  ok('upload becomes an audio track with its audio', up && up.has && up.bars >= 1, JSON.stringify(up));
  ev = await page.evaluate(() => { Project.setMode('pattern'); return window.__events(false, 1); });
  // (audio is queued as buffer sources, not hits — check it via export below)

  // ────────────────────────────────────────────────────────────────
  console.log('\n10. Export');
  const ex = await page.evaluate(async () => {
    Project.setMode('song');
    const r = await window.__bhsRender(8, { master: false });
    const d = r.rendered.getChannelData(0);
    let rms = 0; for (let i = 0; i < d.length; i++) rms += d[i] * d[i];
    const st = Transport.getState();
    return { bars: r.totalBars, dur: r.rendered.duration, expect: Project.songBars() * st.secondsPerStep * 16 + 2, rms: Math.sqrt(rms / d.length) };
  });
  ok('song-mode export renders the whole song', ex.bars > 20 && Math.abs(ex.dur - ex.expect) < 0.05, JSON.stringify(ex));
  ok('…and it has sound', ex.rms > 0.01, 'rms ' + ex.rms.toFixed(3));
  const muteCheck = await page.evaluate(async () => {
    Project.setMode('pattern');
    Project.tracks().forEach(t => Mixer.setMuted(t.id, true));
    const r = await window.__bhsRender(2, { master: false });
    Project.tracks().forEach(t => Mixer.setMuted(t.id, false));
    let peak = 0; r.rendered.getChannelData(0).forEach(v => { peak = Math.max(peak, Math.abs(v)); });
    return peak;
  });
  ok('export respects mixer mutes (everything muted → silence)', muteCheck < 1e-4, 'peak ' + muteCheck);

  const mst = await page.evaluate(async () => {
    Project.setMode('pattern');
    const r = await window.__bhsRender(4, { master: false });
    const out = {};
    for (const st of ['clean', 'deep', 'loud']) {
      const m = await Mastering.master(r.rendered, { style: st });
      let peak = 0; for (let c = 0; c < 2; c++) m.buffer.getChannelData(c).forEach(v => { peak = Math.max(peak, Math.abs(v)); });
      out[st] = { rms: +m.report.after.rmsDb.toFixed(1), peak: +peak.toFixed(3), summary: m.report.summary };
    }
    return out;
  });
  ok('auto-mastering: Clean < Deep < Loud in loudness', mst.clean.rms < mst.deep.rms && mst.deep.rms < mst.loud.rms, JSON.stringify(mst));
  ok('…and the limiter never lets a peak past −1 dB', ['clean', 'deep', 'loud'].every(k => mst[k].peak <= 0.891));
  ok('…and Deep reports what it did (low end, warmth, width)', /low-end weight/.test(mst.deep.summary) && /wider/.test(mst.deep.summary), mst.deep.summary);

  // ────────────────────────────────────────────────────────────────
  console.log('\n11. Save and open — audio included');
  const snap = await page.evaluate(() => ({ n: Project.tracks().length, audio: Project.tracks().filter(t => t.kind === 'audio').length }));
  await page.fill('#projName', 'test-redesign');
  await page.click('#saveBtn');
  await page.waitForFunction(() => /Saved/.test(document.getElementById('status').textContent), null, { timeout: 8000 }).catch(() => {});
  ok('saved', /Saved "test-redesign" with/.test(await page.textContent('#status')), await page.textContent('#status'));
  await page.evaluate(() => Project.reset());
  await page.evaluate(() => window.__bhsLoad('test-redesign'));
  await page.waitForFunction(() => /Opened/.test(document.getElementById('status').textContent), null, { timeout: 8000 }).catch(() => {});
  const back = await page.evaluate(() => ({ n: Project.tracks().length,
    audio: Project.tracks().filter(t => t.kind === 'audio' && Project.getAudio(t.audioId)).length }));
  ok('every track comes back, with every clip\'s audio', back.n === snap.n && back.audio === snap.audio, JSON.stringify({ snap, back }));

  // An old-studio (v2) project, with one recorded loop.
  const v2 = {
    savedAt: '2026-01-01', bpm: 120, version: 2,
    bass: { current: 1, banks: [[{ midi: 36, slide: false }, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null],
                                [null, null, { midi: 40, slide: false }, { midi: 43, slide: true }, null, null, null, null, null, null, null, null, null, null, null, null], null, null] },
    drumParts: [0, 1, 2, 3, 4, 5].map(i => ({ current: 0, banks: [Array.from({ length: 16 }, (_, s) => s % (i + 2) === 0), null, null, null] })),
    drumsMuted: [false, false, false, false, false, false],
    voice: { drive: 12 },
    song: { blocks: [{ v: 0, bars: 2 }, { v: 1, bars: 3 }], enabled: true },
    mixer: { master: 0.9, tracks: { 'drum:0': { volume: 0.4, pan: 0, muted: false, soloed: false, reverb: 0, delay: 0 } } },
    loops: [{ index: 0, bars: 1, volume: 0.9 }]
  };
  await page.evaluate(async (d) => {
    await fetch('/api/projects/old-v2', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: d }) });
  }, v2);
  const wav = fs.readFileSync(wavPath);
  await page.evaluate(async (bytes) => {
    await fetch('/api/projects/old-v2/audio/0', { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: new Uint8Array(bytes) });
  }, Array.from(wav));
  await page.evaluate(() => window.__bhsLoad('old-v2'));
  await page.waitForFunction(() => /Opened "old-v2"/.test(document.getElementById('status').textContent), null, { timeout: 8000 }).catch(() => {});
  const mig = await page.evaluate(() => ({
    ids: Project.tracks().map(t => t.id).join(),
    bpm: Project.bpm(), mode: Project.mode(),
    secs: Project.sections().map(s => s.bars + ':' + s.cells['drum:0'][0]).join(),
    bass: Project.pattern('bass', 1), live: Project.track('bass').live, drive: Project.track('bass').params.drive,
    kit: Project.track('drum:0').sound.kit, vol: Mixer.get('drum:0').volume, loop: !!Project.getAudio(0)
  }));
  ok('old project: 6 drum lanes, the 808 and the loop', mig.ids === 'drum:0,drum:1,drum:2,drum:3,drum:4,drum:5,bass,loop:0', mig.ids);
  ok('old project: tempo, song mode and sections carried over', mig.bpm === 120 && mig.mode === 'song' && mig.secs === '2:0,3:1', JSON.stringify(mig));
  ok('old project: 808 patterns (incl. slide), sound and faders carried over',
     mig.bass.length === 2 && mig.bass[1].sl === true && mig.live === 1 && mig.drive === 12 && mig.kit === 'classic' && Math.abs(mig.vol - 0.4) < 1e-6, JSON.stringify(mig));
  ok('old project: recorded loop audio restored', mig.loop);

  // ────────────────────────────────────────────────────────────────
  console.log('\n12. Ask Claude — its actions apply through the same code as the buttons');
  await page.evaluate(() => { Project.reset(); });
  const done = await page.evaluate(() => window.__bhsApplyClaude([
    { name: 'add_instrument', input: { instrument: 'strings', name: 'Strings', bars: 2 } },
    { name: 'set_notes', input: { track: 'Strings', variation: 'A', notes: [{ step: 0, midi: 60, length: 32, slide: false }, { step: 0, midi: 63, length: 32, slide: false }] } },
    { name: 'set_drum_pattern', input: { track: 'Hi-hat', variation: 'C', steps: Array.from({ length: 16 }, () => true) } },
    { name: 'set_arrangement', input: { play_song: true, sections: [
      { name: 'Intro', bars: 4, tracks: [{ track: 'Strings', variation: 'A', muted_bars: [], solo: false }] },
      { name: 'Drop', bars: 8, tracks: [
        { track: 'Kick', variation: 'B', muted_bars: [], solo: false },
        { track: 'Hi-hat', variation: 'C', muted_bars: [], solo: false },
        { track: 'Snare', variation: 'A', muted_bars: [7, 8], solo: false },
        { track: '808', variation: 'A', muted_bars: [], solo: false }] }] } },
    { name: 'set_sound_param', input: { track: '808', param: 'drive', value: 99 } },
    { name: 'set_tempo', input: { bpm: 140 } }
  ]));
  const cl = await page.evaluate(() => {
    const s = Project.sections(); const id = (n) => window.__track(n).id;
    return {
      n: s.length, mode: Project.mode(), bpm: Project.bpm(),
      introStrings: s[0].cells[id('Strings')].join(), introKick: s[0].cells[id('Kick')].join(),
      dropSnare: s[1].cells[id('Snare')].join(), dropHat: s[1].cells[id('Hi-hat')][0],
      drive: window.__track('808').params.drive
    };
  });
  ok('actions applied', done.length === 6, done.join(' | '));
  ok('new instrument, its notes, and a new hat pattern', await page.evaluate(() => window.__track('Strings').patterns[0].length === 2 && window.__track('Hi-hat').patterns[2].every(Boolean)));
  ok('arrangement: listed tracks play, unlisted are silent, muted bars honoured',
     cl.n === 2 && cl.introStrings === '0,0,0,0' && cl.introKick === '-1,-1,-1,-1' && cl.dropSnare === '0,0,0,0,0,0,-1,-1' && cl.dropHat === 2, JSON.stringify(cl));
  ok('values are clamped (drive 99 → 20) and song mode is on', cl.drive === 20 && cl.mode === 'song' && cl.bpm === 140, JSON.stringify(cl));

  // ────────────────────────────────────────────────────────────────
  console.log('\n13. MIDI keyboard');
  await page.evaluate(() => { Project.reset(); Keys.setTarget(window.__track('808').id); });
  await page.click('#midiBtn');
  await page.click('#midiConnect');
  await page.waitForTimeout(200);
  ok('connects and names the device', /Fake Keys 49/.test(await page.textContent('#midiDevices')));
  await page.evaluate(() => { window.__mn = []; const o = Instruments.noteOn; Instruments.noteOn = function (...a) { window.__mn.push({ id: a[2], midi: a[3], vel: a[4] }); return o.apply(this, a); }; });
  await page.evaluate(() => window.__send([0x90, 36, 100]));
  await page.waitForTimeout(50);
  ok('a MIDI note plays the dock\'s instrument and lights the key',
     await page.evaluate(() => window.__mn.some(n => n.id === '808' && n.midi === 36) && document.querySelector('.key[data-midi="36"]').classList.contains('down')));
  await page.evaluate(() => window.__send([0x90, 36, 0]));
  await page.waitForTimeout(50);
  ok('velocity-0 note-on releases it', await page.evaluate(() => !document.querySelector('.key[data-midi="36"]').classList.contains('down')));
  await page.evaluate(() => { window.__mn = []; window.__send([0x90, 40, 127]); window.__send([0x80, 40, 0]); window.__send([0x90, 41, 20]); window.__send([0x80, 41, 0]); });
  await page.waitForTimeout(50);
  const mv = await page.evaluate(() => window.__mn.map(n => n.vel));
  ok('velocity reaches the instrument', mv.length === 2 && mv[0] > mv[1], JSON.stringify(mv));
  await page.selectOption('#midiChannel', '1');
  await page.evaluate(() => { window.__mn = []; window.__send([0x99, 45, 100]); });
  await page.waitForTimeout(40);
  ok('channel filter ignores other channels', await page.evaluate(() => window.__mn.length === 0));
  await page.selectOption('#midiChannel', '0');
  await page.selectOption('#midiTarget', 'drums');
  await page.evaluate(() => { window.__mh = []; const o = DrumKits.hit; DrumKits.hit = function (...a) { window.__mh.push(a[2].role); return o.apply(this, a); }; });
  await page.evaluate(() => { window.__send([0x99, 36, 100]); window.__send([0x99, 38, 100]); window.__send([0x99, 42, 100]); });
  await page.waitForTimeout(50);
  ok('drum target maps General MIDI notes to the right lanes', await page.evaluate(() => window.__mh.join() === 'kick,snare,hat'), await page.evaluate(() => window.__mh.join()));
  await page.selectOption('#midiTarget', 'dock');

  // ────────────────────────────────────────────────────────────────

  // ────────────────────────────────────────────────────────────────
  console.log('\n13b. Accents, rolls and swing');
  ev = await page.evaluate(() => {
    Project.reset(); Project.setMode('pattern');
    const h = window.__track('Hi-hat');
    const p = new Array(16).fill(false); p[0] = 3; p[2] = 1; p[4] = 32; p[8] = 42; p[12] = 2;
    Project.setPatternSteps(h.id, 0, p);
    return window.__events(false, 1).filter(e => e.role === 'hat');
  });
  ok('an accent is louder than a normal hit, a ghost note softer',
     ev.find(e => Math.abs(e.t) < 1e-9).vel > ev.find(e => Math.abs(e.t - 1.2) < 1e-9).vel &&
     ev.find(e => Math.abs(e.t - 0.2) < 1e-9).vel < 1, JSON.stringify(ev.slice(0, 3).map(e => e.vel)));
  const rollTimes = (from) => ev.filter(e => e.t >= from - 1e-9 && e.t < from + 0.1 - 1e-9).map(e => +e.t.toFixed(4));
  ok('a ×3 roll plays three hits inside its sixteenth', rollTimes(0.4).join() === '0.4,0.4333,0.4667', rollTimes(0.4).join());
  ok('a ×4 roll plays four', rollTimes(0.8).length === 4);
  ev = await page.evaluate(() => {
    const h = window.__track('Hi-hat');
    const p = new Array(16).fill(false); p[0] = 2; p[1] = 2; p[2] = 2; p[3] = 2;
    Project.setPatternSteps(h.id, 0, p);
    Project.setSwing(0.3);
    const r = window.__events(false, 1).filter(e => e.role === 'hat').map(e => +e.t.toFixed(4));
    Project.setSwing(0);
    return r;
  });
  ok('swing pushes every second sixteenth late (30% → 0.03s at 0.1s steps)', ev.join() === '0,0.13,0.2,0.33', ev.join());
  await page.evaluate(() => App.select(window.__track('Hi-hat').id));
  await page.waitForTimeout(80);
  await page.click('.dbrush:has-text("Roll ×3")');
  await page.click(`.drow[data-id="${await page.evaluate(() => window.__track('Hi-hat').id)}"] .dcell[data-step="7"]`);
  ok('the Roll ×3 brush places a triplet roll, shown as ×3',
     await page.evaluate(() => { const t = window.__track('Hi-hat'); return Project.stepInfo(Project.pattern(t.id, t.edit)[7]).roll === 3 &&
       document.querySelector(`.drow[data-id="${t.id}"] .dcell[data-step="7"]`).textContent === '×3'; }));
  await page.click('.dbrush:has-text("Hit")');

  // ────────────────────────────────────────────────────────────────
  console.log('\n13c. Undo and redo');
  await page.evaluate(() => { Mixer.setVolume(window.__track('Kick').id, 0.5); App.select(window.__track('Kick').id); });
  await page.waitForTimeout(400);
  await page.click(`.drow[data-id="${await page.evaluate(() => window.__track('Kick').id)}"] .dcell[data-step="5"]`);
  await page.waitForTimeout(400);
  ok('step placed', await page.evaluate(() => !!Project.pattern(window.__track('Kick').id, 0)[5]));
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(100);
  ok('Ctrl+Z takes it back', await page.evaluate(() => !Project.pattern(window.__track('Kick').id, 0)[5]));
  ok('…without touching the mixer', await page.evaluate(() => Math.abs(Mixer.get(window.__track('Kick').id).volume - 0.5) < 1e-6));
  await page.keyboard.press('Control+Shift+z');
  await page.waitForTimeout(100);
  ok('Ctrl+Shift+Z puts it back', await page.evaluate(() => !!Project.pattern(window.__track('Kick').id, 0)[5]));
  await page.evaluate(() => { Project.removeTrack(window.__track('Clap').id); });
  await page.waitForTimeout(400);
  await page.click('#undoBtn');
  await page.waitForTimeout(100);
  ok('undo brings back a deleted track, with its mixer strip', await page.evaluate(() => !!window.__track('Clap') && !!Mixer.get(window.__track('Clap').id)));

  // ────────────────────────────────────────────────────────────────
  console.log('\n13d. Key highlight and chord helper');
  await page.evaluate(() => { Project.setKey({ root: 0, scale: 'minor' }); App.select(window.__track('Keys').id); Project.setLive(window.__track('Keys').id, 3); Project.clearPattern(window.__track('Keys').id, 3); });
  await page.waitForTimeout(100);
  ok('rows in C minor are lit, others dimmed', await page.evaluate(() =>
    document.querySelectorAll('.rrow.inkey').length > 0 && document.querySelectorAll('.rrow.outkey').length > 0));
  await page.click('.chordbtn');
  const rowY = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.rrow')];
    const c = rows.find(r => r.querySelector('.rkey').title === 'C4');
    c.scrollIntoView({ block: 'center' });
    const lane = document.querySelector('.roll-lane').getBoundingClientRect();
    const r = c.getBoundingClientRect();
    return { x: lane.x + 5, y: r.y + r.height / 2 };
  });
  await page.mouse.click(rowY.x, rowY.y);
  const chord = await page.evaluate(() => Project.pattern(window.__track('Keys').id, 3).map(n => n.m).sort((a, b) => a - b));
  ok('with Chords on, clicking C4 in C minor places C–E♭–G', chord.join() === '60,63,67', chord.join());
  await page.click('.chordbtn');

  // ────────────────────────────────────────────────────────────────
  console.log('\n13e. Pump and metronome');
  const pumps = await page.evaluate(() => {
    Project.setMode('pattern'); Project.setAllLive(0);
    Project.setPump(window.__track('Keys').id, 0.6);
    const ac = new OfflineAudioContext(1, 4410, 44100);
    const calls = [];
    const fake = { gain: { setTargetAtTime: (v, t) => calls.push([+v.toFixed(2), t]) } };
    const p = Sequencer.createPlayer({ ac, out: () => ac.destination, duck: (id) => (id === window.__track('Keys').id ? fake : null) });
    for (let s = 0; s < 16; s++) p.step({ time: s * 0.1, bar: 0, stepInBar: s, stepDur: 0.1, songMode: false });
    return calls;
  });
  ok('every kick ducks a pumped track and lets it back up', pumps.length >= 6 && pumps.length % 2 === 0 && pumps.every((c, i) => c[0] === (i % 2 ? 1 : 0.4)), JSON.stringify(pumps));
  const pumpedRender = await page.evaluate(async () => {
    const r = await window.__bhsRender(1, { master: false });
    return r.rendered.duration > 0;
  });
  ok('export renders with pump on', pumpedRender);
  await page.evaluate(() => Project.setPump(window.__track('Keys').id, 0));

  await page.evaluate(() => { window.__clicks = []; const o = Sequencer.click; Sequencer.click = (t, d) => { window.__clicks.push([t, d]); return o(t, d); }; });
  await page.click('#clickBtn');
  await page.click('#playBtn');
  await page.waitForTimeout(1500);
  await page.click('#playBtn');
  await page.click('#clickBtn');
  ok('Click plays the metronome on the beats, accent on the downbeat', await page.evaluate(() =>
    window.__clicks.length >= 2 && window.__clicks[0][1] === true && window.__clicks.slice(1, 4).every(c => c[1] === false)), await page.evaluate(() => window.__clicks.length));
  await page.evaluate(() => { window.__clicks = []; });
  await page.selectOption('#recSource', 'keys');
  await page.selectOption('#recBars', '1');
  const nBefore = await page.evaluate(() => Project.tracks().length);
  await page.click('#recBtn');
  await page.waitForTimeout(100);
  const ci = await page.evaluate(() => ({ clicks: window.__clicks.map(c => c[0]), playing: Transport.isPlaying, label: document.getElementById('recBtn').textContent }));
  ok('recording from stop counts in one bar of clicks first', ci.clicks.length === 4 && /1 · 2/.test(ci.label), JSON.stringify(ci));
  await page.waitForFunction((n) => Project.tracks().length > n, nBefore, { timeout: 25000 }).catch(() => {});
  ok('…then the take starts on the downbeat and lasts one bar', await page.evaluate(() => {
    const t = Project.tracks()[Project.tracks().length - 1];
    const b = t.kind === 'audio' && Project.getAudio(t.audioId);
    const st = Transport.getState();
    return !!b && Math.abs(b.duration - st.secondsPerStep * 16) < 0.01;
  }), await page.evaluate(() => { const t = Project.tracks()[Project.tracks().length - 1];
    return t.name + ' | ' + document.getElementById('status').textContent + ' | rec=' + Recorder.getState(); }));
  if (await page.evaluate(() => Transport.isPlaying)) await page.click('#playBtn');

  // ────────────────────────────────────────────────────────────────
  console.log('\n13f. Templates');
  const tpl = await page.evaluate(async () => {
    const out = {};
    for (const t of Templates.list()) {
      Project.restore(Templates.build(t.id));
      Project.setMode('pattern');
      const r = await window.__bhsRender(2, { master: false });
      let rms = 0; const d = r.rendered.getChannelData(0); for (let i = 0; i < d.length; i++) rms += d[i] * d[i];
      out[t.id] = { rms: +Math.sqrt(rms / d.length).toFixed(3), tracks: Project.tracks().length, secs: Project.sections().length, bpm: Project.bpm() };
    }
    return out;
  });
  ok('every template builds and makes sound (blank is silent)',
     Object.entries(tpl).every(([id, v]) => id === 'blank' ? v.rms === 0 : v.rms > 0.01), JSON.stringify(tpl));
  await page.evaluate(() => StartScreen.show(true));
  await page.evaluate(() => { window.confirm = () => true; });
  await page.click('.ss-tpl[data-id="trap"]');
  await page.waitForTimeout(150);
  ok('choosing Trap on the start screen loads it in song mode with hi-hat rolls', await page.evaluate(() =>
    !StartScreen.isOpen() && Project.bpm() === 140 && Project.mode() === 'song' &&
    window.__track('Hi-hat').patterns[1].some(v => Project.stepInfo(v) && Project.stepInfo(v).roll > 1)));

  // ────────────────────────────────────────────────────────────────
  console.log('\n13g. Autosave — close the tab, come back, carry on');
  await page.setInputFiles('#audioUpload', path.join(os.tmpdir(), 'bhs-sine.wav'));
  await page.waitForFunction(() => Project.tracks().some(t => t.name === 'bhs-sine'), null, { timeout: 5000 }).catch(() => {});
  await page.evaluate(() => { Project.renameTrack(window.__track('Piano').id, 'Lead line'); Project.setSwing(0.21); });
  await page.waitForTimeout(1800);
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(500);
  ok('start screen offers "Continue where you left off"', await page.evaluate(() =>
    StartScreen.isOpen() && !document.getElementById('ssContinue').hidden && /Continue/.test(document.getElementById('ssContinue').textContent)));
  await page.click('#ssContinue');
  await page.waitForTimeout(600);
  await helpers();
  ok('the song comes back exactly — renamed track, swing, template', await page.evaluate(() =>
    !!window.__track('Lead line') && Math.abs(Project.swing() - 0.21) < 1e-9 && Project.bpm() === 140));
  ok('…including the uploaded audio', await page.evaluate(() => { const t = window.__track('bhs-sine'); return !!t && !!Project.getAudio(t.audioId); }));

  console.log('\n13h. Recorded instruments and drums');
  const rec = await page.evaluate(async () => {
    const ids = Instruments.list().filter(i => Instruments.isSampled(i.id)).map(i => i.id);
    await Promise.all(ids.map(id => Samples.loadInstrument(id)));
    const peaks = {};
    for (const id of ids) {
      const ac = new OfflineAudioContext(1, 44100, 44100);
      const range = Instruments.range(id);
      const h = Instruments.noteOn(ac, ac.destination, id, Math.round((range[0] + range[1]) / 2), 0.9, 0.01);
      h.release(0.6);
      const b = await ac.startRendering();
      let p = 0; b.getChannelData(0).forEach(v => { p = Math.max(p, Math.abs(v)); });
      peaks[id] = +p.toFixed(3);
    }
    const drums = Samples.drums();
    const loaded = await Promise.all(drums.map(d => Samples.loadDrum(d)));
    return { peaks, count: ids.length, drums: drums.length, drumsOk: loaded.every(Boolean) };
  });
  ok(`all ${rec.count} recorded instruments load and sound`, rec.count >= 15 && Object.values(rec.peaks).every(p => p > 0.02), JSON.stringify(rec.peaks));
  ok(`all ${rec.drums} recorded drum hits load`, rec.drumsOk && rec.drums >= 30);
  const recKit = await page.evaluate(async () => {
    // a recorded hit is the file, not the synth stand-in: render the same lane on both kits and compare
    const one = async (kit) => {
      const ac = new OfflineAudioContext(1, 22050, 44100);
      DrumKits.hit(ac, ac.destination, { kit, role: 'snare' }, 0.01, 1);
      const b = await ac.startRendering();
      return Array.from(b.getChannelData(0).slice(500, 4500));
    };
    const a = await one('acoustic'), l = await one('live');
    let diff = 0; a.forEach((v, i) => { diff += Math.abs(v - l[i]); });
    return { diff, kits: DrumKits.kits().filter(k => DrumKits.KITS[k.id].recorded).map(k => k.id) };
  });
  ok('recorded kits play their recordings', recKit.diff > 1 && recKit.kits.length === 4, JSON.stringify(recKit));
  ok('templates use recorded instruments', await page.evaluate(() => {
    const b = Templates.build('boombap');
    return b.kit === 'studio' && b.tracks.some(t => t.instrument === 'real-epiano') && b.tracks.some(t => t.character);
  }));

  console.log('\n13i. Each hit and note: its own volume and left/right');
  await page.evaluate(() => StartScreen.choose('blank'));
  await page.waitForTimeout(200);
  const hitMix = await page.evaluate(async () => {
    const snare = Project.tracks().find(t => t.name === 'Snare');
    Project.setPatternSteps(snare.id, 0, Array.from({ length: 16 }, (_, i) => (i % 4 === 0 ? 2 : false)));
    Project.setMode('pattern');
    Project.tracks().forEach(t => { if (t.id !== snare.id) Mixer.setMuted(t.id, true); });
    const energy = async () => {
      const r = await window.__bhsRender(1, { master: false });
      const L = r.rendered.getChannelData(0), R = r.rendered.getChannelData(1);
      let l = 0, rr = 0; for (let i = 0; i < L.length; i++) { l += L[i] * L[i]; rr += R[i] * R[i]; }
      return { l, r: rr };
    };
    // raw buffer (not normalised) for honest level comparisons
    const raw = async () => {
      const st = Transport.getState();
      const oac = new OfflineAudioContext(2, Math.ceil(st.secondsPerStep * 16 * 44100) + 44100, 44100);
      const player = Sequencer.createPlayer({ ac: oac, out: () => oac.destination });
      for (let s = 0; s < 16; s++) player.step({ time: s * st.secondsPerStep, bar: 0, stepInBar: s, stepDur: st.secondsPerStep, songMode: false });
      const b = await oac.startRendering();
      const L = b.getChannelData(0), R = b.getChannelData(1);
      let l = 0, r = 0; for (let i = 0; i < L.length; i++) { l += L[i] * L[i]; r += R[i] * R[i]; }
      return { l, r };
    };
    const before = await raw();
    [0, 4, 8, 12].forEach(i => Project.setStepMix(snare.id, 0, i, { vel: 0.3 }));
    const quiet = await raw();
    [0, 4, 8, 12].forEach(i => Project.setStepMix(snare.id, 0, i, { vel: null, pan: -1 }));
    const left = await raw();
    const info = Project.stepInfo(Project.pattern(snare.id, 0)[0]);
    Project.tracks().forEach(t => Mixer.setMuted(t.id, false));
    await energy();
    return { before, quiet, left, info };
  });
  ok('turning a hit down makes it quieter', hitMix.quiet.l < hitMix.before.l * 0.3, JSON.stringify([hitMix.before.l, hitMix.quiet.l]));
  ok('panning a hit left puts it in the left speaker', hitMix.left.l > hitMix.left.r * 5 && hitMix.info.pan === -1, JSON.stringify(hitMix.left));
  await page.evaluate(() => App.select(Project.tracks().find(t => t.name === 'Snare').id));
  await page.waitForTimeout(100);
  const vlane = await page.evaluate(() => {
    const cells = document.querySelectorAll('#editor .vrow .vcell.has');
    return { n: cells.length, box: (() => { const r = cells[1].getBoundingClientRect(); return { x: r.left + r.width / 2, top: r.top, h: r.height }; })() };
  });
  ok('the volume lane shows a bar for every hit of the selected drum', vlane.n === 4, JSON.stringify(vlane));
  await page.evaluate(() => document.querySelector('#editor .vrow').scrollIntoView({ block: 'center' }));
  const vl2 = await page.evaluate(() => { const r = document.querySelectorAll('#editor .vrow .vcell.has')[1].getBoundingClientRect(); return { x: r.left + r.width / 2, top: r.top, h: r.height }; });
  await page.mouse.move(vl2.x, vl2.top + vl2.h * 0.8);
  await page.mouse.down(); await page.mouse.up();
  await page.waitForTimeout(100);
  ok('dragging a bar down there makes that hit softer', await page.evaluate(() => {
    const s = Project.tracks().find(t => t.name === 'Snare');
    const i = Project.stepInfo(Project.pattern(s.id, 0)[4]);
    return i.vel < 0.5 && i.pan === -1;
  }));
  const noteMix = await page.evaluate(async () => {
    const t = Project.addTrack({ kind: 'synth', name: 'Keys test', instrument: 'organ', bars: 1 });
    Project.setNotes(t.id, 0, [{ s: 0, m: 60, l: 4 }, { s: 0, m: 64, l: 4 }, { s: 8, m: 67, l: 4 }]);
    Project.setNoteMix(t.id, 0, 0, 60, { vel: 0.2, pan: 0.8 });
    const n = Project.pattern(t.id, 0);
    App.select(t.id);
    await new Promise(r => setTimeout(r, 50));
    return { a: n[0], b: n[1], stems: document.querySelectorAll('#editor .rmix .rstem').length };
  });
  ok('a note keeps its own volume and left/right', noteMix.a.vel === 0.2 && noteMix.a.pan === 0.8 && noteMix.b.vel == null, JSON.stringify(noteMix));
  ok('the piano roll shows one volume bar per note start', noteMix.stems === 2);

  console.log('\n13j. Character — one-knob tone on any track');
  const ch = await page.evaluate(async () => {
    const t = Project.tracks().find(x => x.name === 'Keys test');
    const before = Mixer.get(t.id).charId;
    Project.setCharacter(t.id, 'heavy', 0.8);
    const live = { id: Mixer.get(t.id).charId, amt: Mixer.get(t.id).charAmt };
    const sel = document.querySelector('#editor .charsel');
    const settings = Character.settings('heavy', 0.8);
    const off = Character.settings('heavy', 0);
    const ac = new OfflineAudioContext(1, 4410, 44100);
    const chain = Character.build(ac, 'vocal', 0.6);
    return { before, live, ui: sel ? sel.value : null, flatAtZero: off.low.g === 0 && off.comp.ratio === 1 && off.sat === 0,
             full: settings.low.g > 3, deEsser: !!chain && !!Character.settings('vocal', 0.6).deess, presets: Character.PRESETS.length };
  });
  ok('picking a Character puts it in the track\'s mixer strip', ch.before === 'none' && ch.live.id === 'heavy' && ch.live.amt === 0.8, JSON.stringify(ch));
  ok('…and shows in the editor', ch.ui === 'heavy');
  ok('Amount 0 is the sound untouched; vocal chains include a de-esser', ch.flatAtZero && ch.full && ch.deEsser && ch.presets >= 12);
  const chRender = await page.evaluate(async () => {
    const t = Project.tracks().find(x => x.name === 'Keys test');
    Project.tracks().forEach(x => Mixer.setMuted(x.id, x.id !== t.id));
    const rms = async () => { const r = await window.__bhsRender(1, { master: false }); return r.rendered; };
    Project.setCharacter(t.id, 'none');
    const a = (await rms()).getChannelData(0);
    Project.setCharacter(t.id, 'radio', 1);
    const b = (await rms()).getChannelData(0);
    Project.tracks().forEach(x => Mixer.setMuted(x.id, false));
    let d = 0; for (let i = 0; i < Math.min(a.length, b.length); i++) d += Math.abs(a[i] - b[i]);
    return d / a.length;
  });
  ok('the export goes through the Character too', chRender > 0.005, String(chRender));

  console.log('\n13k. Vocals — polish and Tune (pitch correction)');
  const tune = await page.evaluate(() => {
    // a voice-like tone (fundamental + harmonics, with vibrato) sung 40 cents flat of A4
    const ac = Sequencer.context();
    const rate = 44100, n = rate * 2;
    const buf = ac.createBuffer(1, n, rate);
    const d = buf.getChannelData(0);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const f = 440 * Math.pow(2, -0.4 / 12) * (1 + 0.004 * Math.sin(2 * Math.PI * 5 * i / rate));
      ph += 2 * Math.PI * f / rate;
      d[i] = 0.4 * Math.sin(ph) + 0.2 * Math.sin(2 * ph) + 0.1 * Math.sin(3 * ph);
    }
    const pitch = (b) => {
      const x = b.getChannelData(0).slice(rate / 2, rate / 2 + 2048);
      const r = PitchDetector.detectPitch(x, rate, 20, 600);
      return 69 + 12 * Math.log2(r.freq / 440);
    };
    const hard = Tune.process(ac, buf, { mode: 'hard' });
    const nat = Tune.process(ac, buf, { mode: 'natural' });
    const keyed = Tune.process(ac, buf, { mode: 'hard', key: { root: 0, scale: 'major' } });
    return { before: pitch(buf), hard: pitch(hard.buffer), natural: pitch(nat.buffer), keyed: pitch(keyed.buffer), voiced: hard.voicedShare,
             len: hard.buffer.length === buf.length };
  });
  ok('Tune pulls a flat note onto pitch (hard)', Math.abs(tune.before - 69) > 0.3 && Math.abs(tune.hard - 69) < 0.1, JSON.stringify(tune));
  ok('…natural pulls most of the way, keeping it human', Math.abs(tune.natural - 69) < 0.2 && Math.abs(tune.natural - 69) < Math.abs(tune.before - 69));
  ok('…in C major an A stays an A; timing untouched', Math.abs(tune.keyed - 69) < 0.1 && tune.len && tune.voiced > 0.8);
  const vt = await page.evaluate(async () => {
    const t = Project.tracks().find(x => x.kind === 'audio') || (() => {
      const ac = Sequencer.context(); const b = ac.createBuffer(1, 44100, 44100);
      const id = Project.newAudioId(); Project.setAudio(id, b);
      return Project.addTrack({ kind: 'audio', name: 'Vox', audioId: id, bars: 1 });
    })();
    App.select(t.id);
    await new Promise(r => setTimeout(r, 50));
    const ui = { polish: !!document.querySelector('#editor .voicehead .charsel'), tune: !!document.querySelector('#editor .tunesel'),
                 vocalFirst: document.querySelector('#editor .voicehead .charsel option:nth-child(2)').value };
    Project.setTune(t.id, 'hard');
    for (let i = 0; i < 60 && !Project.hasProcessed(t.id); i++) await new Promise(r => setTimeout(r, 100));
    const tuned = Project.playbackAudio(t) !== Project.getAudio(t.audioId);
    Project.setTune(t.id, 'off');
    const raw = Project.playbackAudio(t) === Project.getAudio(t.audioId);
    return { ui, tuned, raw };
  });
  ok('an audio track has Polish (vocal chains first) and Tune', vt.ui.polish && vt.ui.tune && vt.ui.vocalFirst === 'vocal', JSON.stringify(vt.ui));
  ok('Tune on plays a tuned copy; off gives the original back', vt.tuned && vt.raw, JSON.stringify(vt));

  console.log('\n13l. Guided tour');
  const tour = await page.evaluate(async () => {
    StartScreen.hide();
    if (Transport.isPlaying) Transport.stop();
    Tour.start();
    const first = document.querySelector('.tour-card h3').textContent;
    Tour.next();
    const second = Tour.step();
    document.getElementById('playBtn').click();
    await new Promise(r => setTimeout(r, 1200));
    const advanced = Tour.step();
    const ringShown = getComputedStyle(document.querySelector('.tour-ring')).display !== 'none';
    document.getElementById('playBtn').click();
    let n = 0; while (Tour.step() >= 0 && Tour.step() < Tour.count - 1 && n++ < 30) Tour.next();
    const last = document.querySelector('.tour-card h3').textContent;
    document.querySelector('.tour-next').click();
    return { first, second, advanced, ringShown, last, closed: !document.querySelector('.tour-card'), count: Tour.count };
  });
  ok('the tour starts, and moves on by itself when you press Play', tour.second === 1 && tour.advanced === 2 && tour.ringShown, JSON.stringify(tour));
  ok('…walks every step to the end and closes', tour.count >= 12 && /whole loop/.test(tour.last) && tour.closed);
  ok('start screen and top bar both offer the tour', await page.evaluate(() => !!document.getElementById('ssTour') && !!document.getElementById('tourBtn')));

  console.log('\n13m. Windows — pick what is on screen, move it, size it, fold it, close it');
  await page.evaluate(() => { localStorage.removeItem('bhs.studio.layouts'); document.getElementById('layoutReset').click(); window.scrollTo(0, 0); });
  await page.waitForTimeout(400);
  const box = (id) => page.evaluate((i) => { const e = document.querySelector(`.win[data-win="${i}"]`); const r = e.getBoundingClientRect();
    return { x: r.left, y: r.top + scrollY, w: r.width, h: r.height, shown: !e.hidden && r.height > 0 }; }, id);
  const st = () => page.evaluate(() => Windows.state());
  let s0 = await st();
  ok('standard layout: timeline, pads, editor and pinned keyboard open; mixer, effects, Claude closed',
     s0.timeline.open && s0.pads.open && s0.editor.open && s0.keys.open && s0.keys.pinned && !s0.mixer.open && !s0.fx.open && !s0.claude.open, JSON.stringify(s0));
  await page.click('#winBtn');
  await page.check('#winList input[data-win="mixer"]');
  await page.waitForTimeout(300);
  ok('ticking Mixer in the Windows menu opens it, strips and all', (await box('mixer')).shown && await page.evaluate(() => document.querySelectorAll('#mixerStrips .strip').length > 3));
  await page.uncheck('#winList input[data-win="mixer"]');
  await page.waitForTimeout(200);
  ok('unticking it closes it', !(await box('mixer')).shown);
  await page.keyboard.press('Escape');
  await page.evaluate(() => App.showTab('mix'));
  await page.waitForTimeout(300);
  ok('anything that asked for the old Mixer tab gets the Mixer window', (await box('mixer')).shown);

  const ed0 = await box('editor');
  await page.click('.win[data-win="timeline"] .win-x');
  await page.waitForTimeout(400);
  const ed1 = await box('editor');
  ok('× closes the timeline and the editor moves up into its place', !(await box('timeline')).shown && ed1.y < ed0.y - 100, `${ed0.y} -> ${ed1.y}`);
  await page.click('#winBtn'); await page.check('#winList input[data-win="timeline"]'); await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  ok('…and the Windows menu brings it back (at the bottom)', (await box('timeline')).shown && (await box('timeline')).y > (await box('editor')).y);

  // Drag the editor by its title bar to the very top.
  await page.evaluate(() => window.scrollTo(0, 0));
  const dragTo = async (id, toX, toY) => {
    await page.evaluate((i) => document.querySelector(`.win[data-win="${i}"]`).scrollIntoView({ block: 'start' }), id);
    await page.waitForTimeout(100);
    const h = await page.evaluate((i) => { const r = document.querySelector(`.win[data-win="${i}"] .win-grip`).getBoundingClientRect(); return { x: r.left + 4, y: r.top + 4 }; }, id);
    await page.mouse.move(h.x, h.y); await page.mouse.down();
    const sy = await page.evaluate(() => scrollY);
    const ty = toY - sy;
    for (let k = 1; k <= 8; k++) await page.mouse.move(h.x + (toX - h.x) * k / 8, h.y + (ty - h.y) * k / 8);
    await page.mouse.up();
    await page.waitForTimeout(350);
  };
  const ws0 = await page.evaluate(() => { const r = document.querySelector('.workspace').getBoundingClientRect(); return { x: r.left, y: r.top + scrollY, w: r.width }; });
  await page.evaluate(() => window.scrollTo(0, 0));
  await dragTo('editor', ws0.x + 30, ws0.y + 4);
  const order = await page.evaluate(() => ['editor', 'timeline', 'mixer'].map(i => document.querySelector(`.win[data-win="${i}"]`).getBoundingClientRect().top + scrollY));
  ok('dragging the editor by its title bar to the top puts it first', order[0] < order[1] && order[0] < order[2], JSON.stringify(order));

  // Resize the editor to half the width, then drop the mixer beside it.
  await page.evaluate(() => window.scrollTo(0, 0));
  const rz = await page.evaluate(() => { const r = document.querySelector('.win[data-win="editor"] .win-rzr').getBoundingClientRect(); return { x: r.left + 3, y: Math.min(r.top + 200, innerHeight - 300) }; });
  await page.mouse.move(rz.x, rz.y); await page.mouse.down();
  await page.mouse.move(rz.x - ws0.w * 0.25, rz.y + 1); await page.mouse.move(rz.x - ws0.w * 0.5, rz.y + 1);
  await page.mouse.up();
  await page.waitForTimeout(350);
  s0 = await st();
  ok('dragging its right edge makes the editor half the width', s0.editor.w === 6, JSON.stringify(s0.editor));
  ok('…without fixing its height (the edge only changes the width)', !s0.editor.h);
  const edB = await box('editor');
  // Carry the mixer up past the top of the screen: the page scrolls while it's held there.
  await page.evaluate(() => document.querySelector('.win[data-win="mixer"]').scrollIntoView({ block: 'start' }));
  await page.waitForTimeout(100);
  const mg = await page.evaluate(() => { const r = document.querySelector('.win[data-win="mixer"] .win-grip').getBoundingClientRect(); return { x: r.left + 4, y: r.top + 4 }; });
  await page.mouse.move(mg.x, mg.y); await page.mouse.down();
  await page.mouse.move(mg.x + 20, mg.y - 20); await page.mouse.move(ws0.x + ws0.w * 0.55, 30);
  await page.waitForFunction(() => scrollY === 0, null, { timeout: 5000 }).catch(() => {});
  ok('holding a dragged window at the top edge scrolls the page up', await page.evaluate(() => scrollY === 0));
  await page.mouse.move(ws0.x + ws0.w * 0.55, edB.y + 4);
  await page.mouse.up();
  await page.waitForTimeout(350);
  const mxB = await box('mixer');
  s0 = await st();
  ok('the mixer dropped beside it sits side by side', Math.abs(mxB.y - edB.y) < 4 && mxB.x > edB.x + edB.w - 2 && s0.mixer.x === 6, JSON.stringify([edB, mxB, s0.mixer]));
  const overlap = await page.evaluate(() => {
    const r = [...document.querySelectorAll('.win.ingrid')].filter(e => !e.hidden).map(e => e.getBoundingClientRect());
    for (let a = 0; a < r.length; a++) for (let b = a + 1; b < r.length; b++) {
      const A = r[a], B = r[b];
      if (A.left < B.right - 1 && B.left < A.right - 1 && A.top < B.bottom - 1 && B.top < A.bottom - 1) return true;
    }
    return false;
  });
  ok('windows never overlap', !overlap);

  // Taller by hand, then fit again.
  await page.evaluate(() => document.querySelector('.win[data-win="mixer"] .win-rz').scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(100);
  const rz2 = await page.evaluate(() => { const r = document.querySelector('.win[data-win="mixer"] .win-rz:not(.win-rzr)').getBoundingClientRect(); return { x: r.left + 8, y: r.top + 8 }; });
  await page.mouse.move(rz2.x, rz2.y); await page.mouse.down(); await page.mouse.move(rz2.x, rz2.y - 200); await page.mouse.up();
  await page.waitForTimeout(300);
  ok('dragging the corner up gives it a set height (it scrolls inside)', (await st()).mixer.h > 0 && await page.evaluate(() => document.getElementById('mixerPanel').classList.contains('fixedh')));
  await page.click('.win[data-win="mixer"] .win-fit');
  await page.waitForTimeout(300);
  ok('↕ fits it back to what is inside', !(await st()).mixer.h);

  await page.click('.win[data-win="editor"] .win-min');
  await page.waitForTimeout(300);
  ok('− folds a window up to its title bar', (await box('editor')).h < 130 && (await st()).editor.min);
  await page.evaluate(() => window.__bhsTimeline && App.select(Project.tracks()[0].id));
  await page.evaluate(() => document.querySelector('.tl-row.track .editbtn') && document.querySelector('.tl-row.track .editbtn').click());
  await page.waitForTimeout(300);
  ok('opening an instrument to edit unfolds the editor', !(await st()).editor.min);

  await page.click('.win[data-win="keys"] .win-pin');
  await page.waitForTimeout(350);
  const kb = await page.evaluate(() => ({ cls: document.getElementById('dock').className, pad: getComputedStyle(document.body).getPropertyValue('--dockH').trim(), pos: getComputedStyle(document.getElementById('dock')).position }));
  ok('📌 lets the keyboard go into the layout like any window', /ingrid/.test(kb.cls) && kb.pos === 'absolute' && kb.pad === '0px', JSON.stringify(kb));
  await page.click('.win[data-win="keys"] .win-pin');
  await page.waitForTimeout(300);
  ok('…and pins it back to the bottom', await page.evaluate(() => getComputedStyle(document.getElementById('dock')).position === 'fixed'));

  const layBefore = await st();
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(500);
  await page.evaluate(() => StartScreen.isOpen() && document.getElementById('ssContinue').click());
  await page.waitForTimeout(500);
  await helpers();
  const layAfter = await st();
  const same = ['timeline', 'editor', 'mixer', 'fx', 'keys', 'claude'].every(k => layAfter[k].open === layBefore[k].open && layAfter[k].x === layBefore[k].x && layAfter[k].w === layBefore[k].w && layAfter[k].pinned === layBefore[k].pinned);
  ok('the layout is remembered after a reload', same, JSON.stringify({ layBefore, layAfter }));

  page.once('dialog', d => d.accept('Drums + mixer'));
  await page.click('#winBtn'); await page.click('#layoutSave');
  await page.waitForTimeout(200);
  await page.click('[data-layout="Make a beat"]');
  await page.waitForTimeout(400);
  s0 = await st();
  ok('"Make a beat" layout: just the editor and the keyboard', s0.editor.open && s0.keys.open && !s0.timeline.open && !s0.mixer.open);
  await page.click('#winBtn');
  await page.click('[data-layout="Drums + mixer"]');
  await page.waitForTimeout(400);
  s0 = await st();
  ok('a saved layout comes back from the Windows menu', s0.mixer.open && s0.timeline.open && s0.editor.w === 6 && s0.mixer.x === 6, JSON.stringify(s0));

  console.log('\n13m2. Pads — every drum as a big pad, the Handspace layout');
  await page.evaluate(() => { document.getElementById('layoutReset').click(); window.scrollTo(0, 0); });
  await page.waitForTimeout(400);
  const pd = await page.evaluate(() => ({ pads: [...document.querySelectorAll('#padRoom .padcell')].map(c => c.dataset.id),
    drums: Project.tracks().filter(t => t.kind === 'drum').map(t => t.id) }));
  ok('one pad for every drum track', pd.pads.length > 0 && pd.pads.join() === pd.drums.join(), JSON.stringify(pd));
  await page.evaluate(() => { window.__hits = []; const h = DrumKits.hit; window.__realHit = h;
    DrumKits.hit = (a, d, sound, when, vel) => { window.__hits.push({ role: sound.role, kit: sound.kit, vel }); return h(a, d, sound, when, vel); }; });
  const padXY = (i, fx, fy) => page.evaluate(([i, fx, fy]) => { const f = document.querySelectorAll('#padRoom .padface')[i]; f.scrollIntoView({ block: 'center' });
    const r = f.getBoundingClientRect(); return { x: r.left + r.width * fx, y: r.top + r.height * fy }; }, [i, fx, fy]);
  let xy = await padXY(0, 0.5, 0.5);
  await page.mouse.click(xy.x, xy.y);
  xy = await padXY(0, 0.06, 0.5);
  await page.mouse.click(xy.x, xy.y);
  await page.waitForTimeout(100);
  const hits = await page.evaluate(() => window.__hits.slice());
  const first = await page.evaluate(() => Project.track(document.querySelector('#padRoom .padcell').dataset.id).sound);
  ok('hitting a pad plays its drum', hits.length === 2 && hits[0].role === first.role, JSON.stringify(hits));
  ok('the middle of a pad is a full hit, the edge is softer', hits[0].vel > 0.9 && hits[1].vel < hits[0].vel - 0.2, JSON.stringify(hits));
  await page.evaluate(() => { const c = document.querySelector('#padRoom .padcell'); Sequencer.flash(c.dataset.id); });
  await page.waitForFunction(() => document.querySelector('#padRoom .padcell').classList.contains('hit'), null, { timeout: 2000 }).catch(() => {});
  ok('a pad lights up when its drum sounds', await page.evaluate(() => document.querySelector('#padRoom .padcell').classList.contains('hit')));
  await page.selectOption('#padRoom .padcell:first-child .pad-sound', 'boombap|snap');
  await page.waitForTimeout(100);
  ok('a pad\'s sound box borrows any drum from any kit', await page.evaluate(() => { const t = Project.track(document.querySelector('#padRoom .padcell').dataset.id); return t.sound.kit === 'boombap' && t.sound.role === 'snap'; }));
  await page.selectOption('#padKit', 'house');
  await page.waitForTimeout(100);
  ok('the Kit box puts every pad on one kit', await page.evaluate(() => Project.tracks().filter(t => t.kind === 'drum').every(t => t.sound.kit === 'house')));
  await page.click('#padRoom .padcell:nth-child(2) .pad-m');
  await page.waitForTimeout(100);
  const pm = await page.evaluate(() => { const c = document.querySelectorAll('#padRoom .padcell')[1]; return { muted: Mixer.get(c.dataset.id).muted, dim: c.classList.contains('muted'), chip: document.getElementById('muteChip').textContent }; });
  ok('M under a pad mutes that drum, the pad greys out and the top bar says so', pm.muted && pm.dim && /Muted/.test(pm.chip), JSON.stringify(pm));
  await page.click('#padRoom .padcell:nth-child(2) .pad-m');
  const nPads = await page.evaluate(() => document.querySelectorAll('#padRoom .padcell').length);
  await page.click('#padAdd');
  await page.click('#addMenu .menuitem:has-text("Cowbell")');
  await page.waitForTimeout(200);
  ok('+ Pad adds a drum (a new lane in the song too)', await page.evaluate((n) => document.querySelectorAll('#padRoom .padcell').length === n + 1 &&
     Project.tracks().some(t => t.kind === 'drum' && t.sound.role === 'cowbell'), nPads));
  await page.click('#padWrite');
  ok('Write hits is the same switch as the keyboard\'s Write notes', await page.evaluate(() => document.getElementById('recNotes').getAttribute('aria-pressed') === 'true' && document.getElementById('padWrite').classList.contains('on')));
  await page.click('#padWrite');
  await page.evaluate(() => { DrumKits.hit = window.__realHit; Project.setKit('trap'); });

  console.log('\n13m3. Editing comfort — the grid stays where you scrolled it, locks, slide row, tips');
  await page.evaluate(() => { document.getElementById('layoutReset').click(); const k = window.__track('Kick') || Project.tracks().find(t => t.kind === 'drum'); Project.setTrackBars(k.id, 4); App.select(k.id); });
  await page.waitForTimeout(300);
  const sc = await page.evaluate(() => {
    const g = document.querySelector('.drumgrid'); g.scrollIntoView({ block: 'center' }); g.scrollLeft = g.scrollWidth;
    const gr = g.getBoundingClientRect();
    const c = [...document.querySelectorAll('.drow.sel .dcell')].reverse().find(c => { const r = c.getBoundingClientRect(); return r.left > gr.left + 100 && r.right < gr.right - 10; });
    const r = c.getBoundingClientRect(); return { before: g.scrollLeft, x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.click(sc.x, sc.y);
  await page.waitForTimeout(150);
  ok('clicking a step no longer throws the drum grid back to the far left', sc.before > 50 &&
     Math.abs(await page.evaluate(() => document.querySelector('.drumgrid').scrollLeft) - sc.before) < 2, JSON.stringify(sc));

  // Drum locks: a locked step can't be clicked, cleared or copied over.
  const lk = await page.evaluate(() => {
    const t = Project.track(App.selected());
    const steps = Project.pattern(t.id, t.edit).slice(); steps[0] = 2; steps[1] = false; Project.setPatternSteps(t.id, t.edit, steps);
    Project.toggleStepLock(t.id, t.edit, 0); Project.toggleStepLock(t.id, t.edit, 1);
    Project.clearPattern(t.id, t.edit);
    const afterClear = [!!Project.pattern(t.id, t.edit)[0], !!Project.pattern(t.id, t.edit)[1]];
    const all = new Array(64).fill(3); Project.setPatternSteps(t.id, t.edit, all);
    const afterSet = [Project.codeOf(Project.pattern(t.id, t.edit)[0]), !!Project.pattern(t.id, t.edit)[1], !!Project.pattern(t.id, t.edit)[2]];
    return { afterClear, afterSet };
  });
  ok('a locked drum step survives Clear and anything written over it (an empty locked step stays empty)',
     lk.afterClear.join() === 'true,false' && lk.afterSet.join() === '2,false,true', JSON.stringify(lk));
  await page.click('#editor .lockbtn');
  await page.evaluate(() => document.querySelector('.drow.sel .dcell[data-step="2"]').scrollIntoView({ block: 'center', inline: 'center' }));
  await page.click('.drow.sel .dcell[data-step="2"]');
  ok('with 🔒 Lock on, clicking a step locks it instead of changing it', await page.evaluate(() => { const t = Project.track(App.selected()); return Project.stepLocked(t.id, t.edit, 2) && !!Project.pattern(t.id, t.edit)[2]; }));
  await page.click('#editor .lockbtn');
  await page.click('.drow.sel .dcell[data-step="2"]');
  ok('…and with Lock off a locked step ignores clicks', await page.evaluate(() => { const t = Project.track(App.selected()); return !!Project.pattern(t.id, t.edit)[2] && document.querySelector('.drow.sel .dcell[data-step="2"]').classList.contains('locked'); }));
  await page.evaluate(() => { const t = Project.track(App.selected()); [0, 1, 2].forEach(i => Project.toggleStepLock(t.id, t.edit, i)); Project.toggleLaneLock(t.id); });
  ok('a whole lane can be locked', await page.evaluate(() => { const t = Project.track(App.selected()); const was = JSON.stringify(Project.pattern(t.id, t.edit)); Project.clearPattern(t.id, t.edit); return JSON.stringify(Project.pattern(t.id, t.edit)) === was; }));
  await page.evaluate(() => { const t = Project.track(App.selected()); Project.toggleLaneLock(t.id); Project.setTrackBars(t.id, 1); });

  // Piano roll locks: notes and rows.
  const pr = await page.evaluate(() => {
    const t = Project.tracks().find(x => x.kind === 'synth'); App.select(t.id);
    Project.setNotes(t.id, 0, [{ s: 0, m: 60, l: 2 }, { s: 4, m: 62, l: 2 }, { s: 8, m: 64, l: 2 }]);
    Project.toggleNoteLock(t.id, 0, 0, 60); Project.toggleRowLock(t.id, 64);
    Project.clearPattern(t.id, 0);
    const kept = Project.pattern(t.id, 0).map(n => n.m).sort();
    Project.setNotes(t.id, 0, [{ s: 2, m: 64, l: 1 }, { s: 2, m: 65, l: 1 }]);
    const after = Project.pattern(t.id, 0).map(n => n.s + ':' + n.m).sort();
    const saved = JSON.parse(JSON.stringify(Project.serialize())).tracks.find(x => x.id === t.id);
    return { kept, after, savedRows: saved.lockRows, savedLk: saved.patterns[0].some(n => n.lk) };
  });
  ok('locked notes and locked rows survive Clear', pr.kept.join() === '60,64', JSON.stringify(pr));
  ok('nothing new can be written into a locked row', pr.after.join() === '0:60,2:65,8:64', JSON.stringify(pr));
  ok('locks are saved with the song', JSON.stringify(pr.savedRows) === '[64]' && pr.savedLk);
  await page.evaluate(() => { const t = Project.track(App.selected()); Project.toggleNoteLock(t.id, 0, 0, 60); Project.toggleRowLock(t.id, 64); Project.clearPattern(t.id, 0); });

  const sl = await page.evaluate(() => {
    const t = Project.tracks().find(x => x.instrument === '808') || Project.addTrack({ kind: 'synth', name: 'Sub', instrument: '808' });
    Project.setNotes(t.id, 0, [{ s: 0, m: 36, l: 1 }, { s: 1, m: 38, l: 1 }]); App.select(t.id);
    const btnEl = document.querySelector('#editor .slidebtn'), mix = document.querySelector('#editor .rmix'), ruler = document.querySelector('#editor .roll-ruler');
    return { inSlideRow: !!(btnEl && btnEl.closest('.rslide')), belowVol: btnEl && mix ? btnEl.getBoundingClientRect().top > mix.getBoundingClientRect().top : false, notOnTop: !ruler.querySelector('.slidebtn') };
  });
  ok('the 808 slide buttons sit at the bottom, under the volume lane', sl.inSlideRow && sl.belowVol && sl.notOnTop, JSON.stringify(sl));

  const tips = await page.evaluate(() => { const e = document.querySelector('#editor .explain'); return { hidden: !e || getComputedStyle(e).display === 'none' }; });
  ok('the explanation paragraphs are hidden unless ⓘ Tips is on', tips.hidden);
  await page.click('#tipsBtn');
  ok('…ⓘ Tips shows them', await page.evaluate(() => getComputedStyle(document.querySelector('#editor .explain')).display !== 'none'));
  await page.click('#tipsBtn');

  console.log('\n13m4. More sounds — the General MIDI set and the sound library');
  const gm = await page.evaluate(() => {
    const list = Instruments.list();
    const gmIds = list.filter(i => i.id.startsWith('gm-')).map(i => i.id);
    const groups = [...new Set(list.map(i => i.group))];
    return { n: gmIds.length, groups, has: ['gm-accordion', 'gm-drawbar-organ', 'gm-choir-aahs', 'gm-steel-drums', 'gm-seashore'].filter(x => gmIds.includes(x)) };
  });
  ok(`the General MIDI sounds are in the instrument list (${gm.n})`, gm.n >= 100 && gm.has.length === 5, JSON.stringify(gm.has));
  ok('…grouped like a keyboard\'s sound list', ['Organ & accordion', 'Woodwinds', 'World', 'Sound effects on the keys'].every(g => gm.groups.includes(g)), gm.groups.join(' | '));
  const gmPeak = await page.evaluate(async () => {
    await Samples.loadInstrument('gm-accordion');
    const ac = new OfflineAudioContext(1, 44100, 44100);
    const h = Instruments.noteOn(ac, ac.destination, 'gm-accordion', 64, 0.9, 0.01); h.release(0.6);
    const b = await ac.startRendering(); let pk = 0; b.getChannelData(0).forEach(v => { pk = Math.max(pk, Math.abs(v)); }); return pk;
  });
  ok('a General MIDI instrument (accordion) loads and plays', gmPeak > 0.02, String(gmPeak));
  await page.click('#addTrackBtn');
  await page.click('#addMenu .menuitem:has-text("Organ & accordion")');
  await page.click('#addMenu .menuitem:has-text("Church Organ")');
  await page.waitForTimeout(150);
  ok('+ Add instrument opens by group, then the instrument', await page.evaluate(() => Project.track(App.selected()).instrument === 'gm-church-organ'));

  const lib = await page.evaluate(() => { const L = Samples.library(); return { n: Object.keys(L).length, groups: [...new Set(Object.values(L).map(x => x.group))], loops: Object.values(L).filter(x => x.beats).length }; });
  ok(`the sound library is in (${lib.n} effects, riffs, loops and drums)`, lib.n >= 60 && lib.loops >= 8 && lib.groups.includes('Sound effects'), JSON.stringify(lib));
  await page.click('#addTrackBtn');
  await page.click('#addMenu .menuitem:has-text("Drum loops")');
  await page.click('#addMenu .menuitem:has-text("Amen break")');
  await page.waitForTimeout(300);
  const amen = await page.evaluate(async () => {
    const t = Project.track(App.selected());
    await Samples.loadLib('loop-amen');
    const info = Samples.library()['loop-amen'];
    window.__bpmWas = Project.bpm(); window.__kitWas = Project.kit();
    Project.setBpm(100);
    let rate = null;
    const ac = new OfflineAudioContext(1, 4410, 44100);
    const orig = ac.createBufferSource.bind(ac);
    ac.createBufferSource = () => { const s = orig(); window.__lastSrc = s; return s; };
    DrumKits.hit(ac, ac.destination, t.sound, 0, 1);
    rate = window.__lastSrc && window.__lastSrc.playbackRate.value;
    const want = info.len / (info.beats * 60 / 100);
    Project.setKit('house');
    return { kind: t.kind, sound: t.sound, rate, want, keptLib: Project.track(t.id).sound.kit === 'lib' };
  });
  ok('a library loop becomes a lane on the drum machine and pads', amen.kind === 'drum' && amen.sound.kit === 'lib' && amen.sound.role === 'loop-amen', JSON.stringify(amen));
  ok('…and is stretched to fit the song\'s tempo', amen.rate && Math.abs(amen.rate - amen.want) < 0.01, JSON.stringify(amen));
  ok('…the Kit box leaves library lanes alone', amen.keptLib);
  ok('library sounds are in every lane\'s sound box', await page.evaluate(() => !!document.querySelector('#editor .lane-sound option[value="lib|vinyl-scratch"]')));
  await page.evaluate(() => { Project.setKit(window.__kitWas); Project.setBpm(window.__bpmWas); });

  console.log('\n13n. Hear less of it — solo the one you are editing, unmute all, loop one section');
  await page.evaluate(() => App.select(window.__track('Snare').id));
  await page.click('#hearOnlyBtn');
  await page.waitForTimeout(150);
  const solo = await page.evaluate(() => ({ only: Project.tracks().filter(t => Mixer.get(t.id).soloed).map(t => t.name), chip: document.getElementById('muteChip').textContent, bar: !document.getElementById('hearBar').hidden }));
  ok('"Hear only this" solos just the instrument you are editing', solo.only.join() === 'Snare' && /Hearing only Snare/.test(solo.chip) && solo.bar, JSON.stringify(solo));
  await page.click('#muteChip button');
  await page.waitForTimeout(150);
  ok('the top bar chip\'s "Hear all" turns it off', await page.evaluate(() => Project.tracks().every(t => !Mixer.get(t.id).soloed) && document.getElementById('hearBar').hidden));
  await page.evaluate(() => { Mixer.setMuted(window.__track('Kick').id, true); Mixer.setMuted(window.__track('Clap').id, true); });
  await page.waitForTimeout(100);
  ok('muted instruments are named in the top bar', /Muted: Kick \+ Clap/.test(await page.textContent('#muteChip')));
  await page.click('#muteChip button');
  await page.waitForTimeout(100);
  ok('"Unmute all" brings everything back', await page.evaluate(() => Project.tracks().every(t => !Mixer.get(t.id).muted)));

  await page.evaluate(() => { Project.setMode('song'); });
  await page.waitForTimeout(150);
  await page.evaluate(() => { if (Project.sections().length < 2) Project.addSection(null); });
  await page.waitForTimeout(150);
  await page.evaluate(() => document.querySelector('.tl-sec[data-sec="1"] .secloop').click());
  await page.waitForTimeout(250);
  const lp = await page.evaluate(() => { const s = Transport.getState(); const v = Project.sections()[1];
    return { start: s.loopStart, len: s.loopLength, want: [Project.sectionStart(1) * 16, v.bars * 16], chip: document.getElementById('loopChip').textContent,
             marked: document.querySelector('.tl-sec[data-sec="1"]').classList.contains('looped'), playing: Transport.isPlaying }; });
  ok('⟲ on a section loops just that section', lp.start === lp.want[0] && lp.len === lp.want[1] && lp.marked && /Looping/.test(lp.chip), JSON.stringify(lp));
  await page.click('#loopChip button');
  await page.waitForTimeout(200);
  ok('"Whole song" in the top bar plays the whole song again', await page.evaluate(() => { const s = Transport.getState(); return s.loopStart === 0 && s.loopLength === Project.songBars() * 16 && !Sequencer.loopedSection(); }));
  await page.evaluate(() => { Transport.stop(); Project.setMode('pattern'); localStorage.removeItem('bhs.studio.layouts'); document.getElementById('layoutReset').click(); });
  await page.waitForTimeout(300);

  // ────────────────────────────────────────────────────────────────
  console.log('\n14. Other pages, and browsers without MIDI');
  const p2 = await browser.newPage();
  const errs2 = [];
  p2.on('pageerror', e => errs2.push(e.message));
  const resp = await p2.goto(BASE + '/practice.html', { waitUntil: 'load' });
  await p2.waitForTimeout(300);
  ok('Practice Mode still loads cleanly', resp.status() === 200 && errs2.length === 0, errs2.join('; '));
  await p2.close();
  const p3 = await browser.newPage();
  await p3.addInitScript(() => { Object.defineProperty(Navigator.prototype, 'requestMIDIAccess', { value: undefined, configurable: true }); });
  await p3.goto(URL, { waitUntil: 'load' });
  await p3.waitForTimeout(300);
  ok('no-MIDI browser disables Connect with an explanation',
     (await p3.isDisabled('#midiConnect')) && /Safari/.test(await p3.evaluate(() => document.getElementById('midiStatus').textContent)));
  await p3.close();
  const p5 = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errs5 = [];
  p5.on('pageerror', e => errs5.push(e.message));
  await p5.goto(URL, { waitUntil: 'load' });
  await p5.waitForTimeout(300);
  ok('phone width loads without errors or sideways page scroll',
     errs5.length === 0 && await p5.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), errs5.join('; '));
  await p5.evaluate(() => { StartScreen.isOpen() && StartScreen.choose('demo'); Windows.useLayout({ timeline: { open: true, y: 0 }, editor: { open: true, x: 0, w: 6, y: 1 },
    mixer: { open: true, x: 6, w: 6, y: 1 }, fx: { open: true, y: 2 }, claude: { open: true, y: 3 }, keys: { open: true, pinned: false, y: 4 } }); });
  await p5.waitForTimeout(500);
  const ph = await p5.evaluate(() => {
    const r = [...document.querySelectorAll('.win.ingrid')].filter(e => !e.hidden).map(e => e.getBoundingClientRect());
    return { n: r.length, full: r.every(b => b.width > innerWidth - 40 && b.left >= 0 && b.right <= innerWidth + 1),
             stacked: r.sort((a, b) => a.top - b.top).every((b, i, a) => i === 0 || b.top >= a[i - 1].bottom - 1), sw: document.documentElement.scrollWidth <= innerWidth + 1 };
  });
  ok('on a phone every window is full width and they stack, side-by-side layouts included', ph.n === 7 && ph.full && ph.stacked && ph.sw, JSON.stringify(ph));
  await p5.close();
  const p6 = await browser.newPage();
  const errs6 = [];
  p6.on('pageerror', e => errs6.push(e.message));
  await p6.goto(BASE + '/manual.html', { waitUntil: 'networkidle' });
  await p6.waitForTimeout(300);
  const man = await p6.evaluate(async () => {
    const shots = [...document.querySelectorAll('figure.shot')].map(f => f.dataset.shot);
    const missing = [];
    for (const s of shots) { const r = await fetch('manual/' + s + '.png', { method: 'HEAD' }); if (!r.ok) missing.push(s); }
    return { shots: shots.length, marks: document.querySelectorAll('.mark').length, missing };
  });
  ok('the user manual loads with every screenshot and its numbered callouts',
     errs6.length === 0 && man.shots >= 12 && man.marks >= 50 && man.missing.length === 0, JSON.stringify(man) + errs6.join('; '));
  await p6.close();

  console.log('\n14b. Installable app');
  const pwa = await page.evaluate(async () => {
    const m = await (await fetch('/manifest.webmanifest')).json();
    const reg = await navigator.serviceWorker.getRegistration();
    return { name: m.name, display: m.display, icons: m.icons.length, sw: !!reg };
  });
  ok('manifest + service worker in place (installs to the home screen, opens offline)',
     pwa.name === 'Rhythm Shop' && pwa.display === 'standalone' && pwa.icons >= 3 && pwa.sw, JSON.stringify(pwa));

  console.log('\n15. No page errors throughout');
  ok('clean console', errors.length === 0, errors.slice(0, 3).join(' | '));

  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
