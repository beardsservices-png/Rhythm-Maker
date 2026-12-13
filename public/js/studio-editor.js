// studio-editor.js — edit the selected track's pattern.
//
//   drum lane   → the whole drum machine: every lane, its sound, its A/B/C/D
//   instrument  → a piano roll: click to add a note, drag to make it longer,
//                 drag a note to move it, click it to delete
//   audio       → the clip's waveform with its bars marked, length and volume
//
// The editor always shows the pattern you picked with the letters (A B C D) —
// in Loop-parts mode that's also what plays, so you hear what you're editing.

(function () {
  const root = document.getElementById('editor');
  if (!root) return;
  const SPB = Project.STEPS_PER_BAR;
  const NAMES = Project.NAMES;
  const NOTE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const noteName = (m) => NOTE[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
  const isBlack = (m) => [1, 3, 6, 8, 10].includes(((m % 12) + 12) % 12);

  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const btn = (cls, text, title, fn) => {
    const b = el('button', cls, text);
    if (title) b.title = title;
    b.addEventListener('click', (e) => { e.stopPropagation(); fn(e, b); });
    return b;
  };

  let current = null;           // track id being shown
  let dragging = false;         // suppress re-render mid-drag
  const noteLen = new Map();    // trackId -> default note length in steps

  function letterPicker(t, onPick) {
    const wrap = el('div', 'letters');
    NAMES.forEach((L, v) => {
      let cls = 'lbtn';
      if (t.edit === v) cls += ' on';
      if (Project.mode() === 'pattern' && t.live === v) cls += ' live';
      if (t.pending === v) cls += ' queued';
      const b = btn(cls, L, `Edit pattern ${L}` + (Project.mode() === 'pattern' ? ' (and play it)' : ''), () => {
        Project.setLive(t.id, v);
        if (onPick) onPick(v);
      });
      wrap.appendChild(b);
    });
    return wrap;
  }

  function copyMenu(t, anchor, allDrums) {
    const items = [{ heading: allDrums ? `Copy every drum lane's ${NAMES[t.edit]} to…` : `Copy ${t.name} ${NAMES[t.edit]} to…` }];
    NAMES.forEach((L, v) => {
      if (v === t.edit) return;
      items.push({ label: `→ ${L}`, act: () => {
        const from = t.edit;
        if (allDrums) Project.tracks().filter(x => x.kind === 'drum').forEach(x => Project.copyPattern(x.id, x.edit, v));
        else Project.copyPattern(t.id, from, v);
        App.msg(`Copied to ${L}. Pick ${L} to change it — a chorus is usually the verse with something added.`);
      } });
    });
    if (!allDrums) {
      items.push({ heading: 'Or to another one' });
      items.push({ label: t.kind === 'drum' ? 'To another drum lane  \u25B8' : 'To another instrument  \u25B8', cls: 'submenu',
                   act: () => setTimeout(() => copyToOther(t, anchor), 0) });
    }
    App.menu(anchor, items);
  }

  // Copy this pattern onto a letter of a DIFFERENT instrument / drum lane of the same kind.
  function copyToOther(t, anchor) {
    const others = Project.tracks().filter(x => x.id !== t.id && x.kind === t.kind);
    if (!others.length) {
      App.msg(t.kind === 'drum' ? 'There is no other drum lane to copy to — add one first.' : 'There is no other instrument to copy to — add one first (+ Add instrument).');
      return;
    }
    const from = t.edit;
    const items = [{ heading: `Copy ${t.name} ${NAMES[from]} to which ${t.kind === 'drum' ? 'lane' : 'instrument'}?` }];
    others.forEach(o => items.push({
      label: o.name + '  \u25B8', cls: 'submenu',
      act: () => setTimeout(() => {
        const lets = [{ heading: `${t.name} ${NAMES[from]} \u2192 ${o.name}, which letter?` }];
        NAMES.forEach((L, v) => {
          const pat = o.patterns[v] || [];
          const has = o.kind === 'drum' ? pat.some(x => Project.stepInfo(x)) : pat.length > 0;
          lets.push({ label: `${L}${has ? '   (has something \u2014 replaced)' : '   (empty)'}`, act: () => {
            if (Project.copyPatternTo(t.id, from, o.id, v)) {
              App.msg(`Copied ${t.name} ${NAMES[from]} to ${o.name} ${L}. Pick ${o.name} and its ${L} to hear and change it.`);
            } else App.msg('Could not copy that.', true);
          } });
        });
        App.menu(anchor, lets);
      }, 0)
    }));
    App.menu(anchor, items);
  }

  // Move some bars' notes (or all of them) up or down: an octave, a whole step, a half step.
  const MOVES = [
    ['Down an octave', -12, 'down an octave'], ['Up an octave', 12, 'up an octave'],
    ['Down a whole step (2 semitones)', -2, 'down a whole step'], ['Up a whole step (2 semitones)', 2, 'up a whole step'],
    ['Down a half step (1 semitone)', -1, 'down a half step'], ['Up a half step (1 semitone)', 1, 'up a half step']
  ];
  function transposeMenu(t, anchor) {
    const L = NAMES[t.edit], total = t.bars * SPB;
    const spans = [{ label: `Whole pattern (all ${t.bars} bar${t.bars === 1 ? '' : 's'})`, from: 0, to: total, what: 'the whole pattern' }];
    for (let b = 0; b < t.bars; b++) spans.push({ label: `Bar ${b + 1} only`, from: b * SPB, to: (b + 1) * SPB, what: `bar ${b + 1}` });
    if (t.bars >= 4) {
      spans.push({ label: 'Bars 1\u20132', from: 0, to: 2 * SPB, what: 'bars 1\u20132' });
      spans.push({ label: 'Bars 3\u20134', from: 2 * SPB, to: 4 * SPB, what: 'bars 3\u20134' });
    }
    const items = [{ heading: `Move which notes of ${t.name} ${L}?` }];
    spans.forEach(sp => items.push({ label: sp.label + '  \u25B8', cls: 'submenu', act: () => setTimeout(() => {
      const moves = [{ heading: `Move ${sp.what} of ${t.name} ${L}\u2026` }];
      MOVES.forEach(([label, semis, said]) => moves.push({ label, act: () => {
        const r = Project.transposeNotes(t.id, t.edit, sp.from, sp.to, semis);
        const extra = (r.skippedLocked ? ` ${r.skippedLocked} locked note${r.skippedLocked === 1 ? ' stayed' : 's stayed'} put.` : '') +
                      (r.skippedRange ? ` ${r.skippedRange} would have gone off the keyboard, so stayed.` : '');
        App.msg(r.moved ? `Moved ${r.moved} note${r.moved === 1 ? '' : 's'} in ${sp.what} ${said}.${extra} Undo (Ctrl+Z) puts them back.`
                        : `No notes to move in ${sp.what}.${extra}`, !r.moved);
      } }));
      App.menu(anchor, moves);
    }, 0) }));
    App.menu(anchor, items);
  }

  function preview(t, midi) {
    const ac = App.ensureAudio(); if (!ac) return;
    const h = Instruments.noteOn(ac, Sequencer.liveInput(t.id), t.instrument, midi, 0.8, ac.currentTime, t.params);
    if (h) h.release(ac.currentTime + 0.3);
  }

  // ════════════════ character (one-knob tone) ════════════════
  /** "Character [Warm ▾] Amount ──●──" for any track. Vocal flavours first on audio tracks. */
  function characterField(t, label) {
    const wrap = el('span', 'charfield');
    const ch = t.character || { id: 'none', amount: 0.6 };
    const sel = el('select', 'tb-sel charsel');
    const list = Character.list(t.kind === 'audio');
    list.forEach(c => { const o = el('option', null, c.label); o.value = c.id; o.title = c.hint; if (c.id === ch.id) o.selected = true; sel.appendChild(o); });
    sel.title = Character.hint(ch.id);
    const amt = el('input');
    amt.type = 'range'; amt.min = '0'; amt.max = '1'; amt.step = '0.05'; amt.value = String(ch.amount);
    amt.className = 'charamt';
    amt.title = 'How much of it — 0 is the sound untouched';
    amt.disabled = ch.id === 'none';
    const val = el('b', 'charval', ch.id === 'none' ? '' : Math.round(ch.amount * 100) + '%');
    sel.addEventListener('change', () => {
      ownChar = true;
      try { Project.setCharacter(t.id, sel.value, parseFloat(amt.value)); } finally { ownChar = false; }
      render();
      App.msg(sel.value === 'none' ? `${t.name}: Character off.` : `${t.name}: ${Character.label(sel.value)} — ${Character.hint(sel.value)} Turn Amount up or down to taste.`);
    });
    amt.addEventListener('input', () => {
      val.textContent = Math.round(parseFloat(amt.value) * 100) + '%';
      ownChar = true;    // don't rebuild the editor under the slider being dragged
      try { Project.setCharacter(t.id, sel.value, parseFloat(amt.value)); } finally { ownChar = false; }
    });
    const l = el('label', 'field inline', (label || 'Character') + ' ');
    l.title = 'One-knob tone shaping: pick a flavour, then turn Amount up until it sounds right.';
    l.appendChild(sel);
    wrap.appendChild(l);
    wrap.appendChild(amt);
    wrap.appendChild(val);
    return wrap;
  }

  let ownChar = false;     // a Character change made by the editor's own controls

  // ════════════════ hit / note volume and left-right lanes ════════════════
  // Under the drum machine (for the selected lane) and under the piano roll:
  // one bar per hit or note. Drag up/down to set it; drag across to do many.
  let mixMode = 'vel';               // 'vel' | 'pan'
  function mixToggle() {
    const w = el('div', 'letters mixmode');
    [['vel', 'Volume', 'How loud each hit or note is'], ['pan', 'Left / right', 'Where each hit or note sits, left to right']].forEach(([m, lab, title]) => {
      w.appendChild(btn('dbrush' + (mixMode === m ? ' on' : ''), lab, title, () => { mixMode = m; render(); }));
    });
    return w;
  }
  /** Value from a pointer's height in a lane cell: volume 0.05–1.3, or pan −1 (top, left) … +1 (bottom, right). */
  function laneValue(e, cell) {
    const r = cell.getBoundingClientRect();
    const k = 1 - Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
    if (mixMode === 'vel') return Math.max(0.05, Math.round(k * 1.3 * 20) / 20);
    const p = Math.round((1 - k) * 2 * 20 - 20) / 20;
    return Math.abs(p) < 0.08 ? 0 : p;
  }
  function paintMixCell(c, vel, pan, max = 1.3) {
    const bar = c.firstChild;
    if (vel == null) { bar.style.display = 'none'; c.title = ''; return; }
    bar.style.display = 'block';
    if (mixMode === 'vel') {
      bar.style.top = ''; bar.style.bottom = '0';
      bar.style.height = Math.round(vel / max * 100) + '%';
      c.title = `Volume ${Math.round(vel * 100)}%`;
    } else {
      const h = Math.abs(pan) * 50;
      bar.style.bottom = '';
      bar.style.top = (pan < 0 ? 50 - h : 50) + '%';
      bar.style.height = Math.max(2, h) + '%';
      c.title = pan === 0 ? 'Centre' : pan < 0 ? `${Math.round(-pan * 100)}% left` : `${Math.round(pan * 100)}% right`;
    }
  }
  function mixHint() {
    return mixMode === 'vel'
      ? 'Drag a bar up or down to make that hit louder or quieter (100% = a normal hit). Drag across to shape many. Double-click resets.'
      : 'Drag up for left, down for right (the middle line is centre). Double-click centres it.';
  }

  // ════════════════ drums ════════════════
  function soundSelect(t) {
    const sel = el('select', 'tb-sel lane-sound');
    sel.title = 'This lane\'s sound — borrow it from any kit';
    DrumKits.soundOptions(sel, t.sound);
    sel.addEventListener('change', () => {
      const [kit, role] = sel.value.split('|');
      Project.setSound(t.id, { kit, role });
      const ac = App.ensureAudio();
      if (ac) DrumKits.hit(ac, Mixer.input(t.id), { kit, role }, ac.currentTime, 0.9);
    });
    // The ▶ hears whatever the box says now, without changing the lane.
    const wrap = el('div', 'lane-wrap');
    wrap.appendChild(sel);
    wrap.appendChild(Preview.button(() => { const [kit, role] = sel.value.split('|'); return { sound: { kit, role } }; }));
    return wrap;
  }

  let drumPaint = null;
  /** 🎲 on a drum lane: a new pattern for that drum in the letter it's on (randomize.js shapes it by the drum). */
  function randomLane(t) {
    if (typeof Randomize === 'undefined' || t.lockLane) return;
    const role = (t.sound && t.sound.role) || 'perc';
    Project.setPatternSteps(t.id, t.edit, Randomize.drums(role, t.bars).map(c => c || false));
  }
  function renderDrums(sel) {
    const drums = Project.tracks().filter(t => t.kind === 'drum');
    const head = el('div', 'ed-head');
    head.appendChild(el('h3', null, 'Drum machine'));
    const kit = el('select', 'tb-sel');
    kit.title = 'Change every lane to this kit';
    DrumKits.kits().forEach(k => { const o = el('option', null, k.label); o.value = k.id; if (k.id === Project.kit()) o.selected = true; kit.appendChild(o); });
    kit.addEventListener('change', () => { Project.setKit(kit.value); App.msg(`Kit: ${DrumKits.KITS[kit.value].label}. Each lane can still borrow a sound from another kit.`); });
    const kl = el('label', 'field inline', 'Kit ');
    kl.appendChild(kit);
    head.appendChild(kl);
    head.appendChild(btn('', 'Copy beat to…', 'Copy every lane\'s current pattern to another letter', (e, b) => copyMenu(sel, b, true)));
    head.appendChild(btn('', 'Copy lane to…', 'Copy this lane\'s pattern to another letter, or to another drum lane', (e, b) => copyMenu(sel, b, false)));
    head.appendChild(btn('micbtn', '\uD83C\uDFA4 Tap in', `Record yourself tapping, clicking or beatboxing into ${sel.name} ${NAMES[sel.edit]}: a count-in, then ${sel.bars} bar${sel.bars === 1 ? '' : 's'}. Each tap becomes a hit (headphones on)`, () => VoiceIn.fill(sel.id)));
    head.appendChild(btn('dicebtn', '🎲 Random beat', 'A new random beat on every lane (each in the letter it is on). Locked steps stay; Undo takes it back', () => {
      Project.tracks().filter(t => t.kind === 'drum').forEach(t => randomLane(t));
      App.msg('New random beat. Press again for another, or Undo to go back.');
    }));
    head.appendChild(btn('', 'Clear lane', `Empty ${sel.name} ${NAMES[sel.edit]} (locked steps stay)`, () => Project.clearPattern(sel.id, sel.edit)));
    head.appendChild(lockButton('drum'));
    root.appendChild(head);

    // What a click places: a normal hit, an accent, a soft ghost note, or a
    // roll (2, 3 or 4 hits inside the step — the trap hi-hat roll).
    const tools = el('div', 'ed-head drumtools');
    const brushes = el('div', 'letters dbrushes');
    brushes.appendChild(el('span', 'dim', 'Click places'));
    BRUSHES.forEach(([code, label, title]) => {
      const b = btn('dbrush' + (drumBrush === code ? ' on' : ''), label, title, () => { drumBrush = code; render(); });
      brushes.appendChild(b);
    });
    tools.appendChild(brushes);
    const sw = el('input');
    sw.type = 'range'; sw.min = '0'; sw.max = '0.6'; sw.step = '0.01'; sw.value = String(Project.swing());
    sw.title = 'Swing: pushes every second sixteenth late — 0 is straight, ~30% is a lazy shuffle';
    const swv = el('b', 'swingval', Math.round(Project.swing() * 100) + '%');
    sw.addEventListener('input', () => { swv.textContent = Math.round(parseFloat(sw.value) * 100) + '%'; });
    sw.addEventListener('change', () => Project.setSwing(parseFloat(sw.value)));
    const swl = el('label', 'field inline', 'Swing (whole song) ');
    swl.appendChild(sw); swl.appendChild(swv);
    tools.appendChild(swl);
    tools.appendChild(characterField(sel, sel.name + ' character'));
    root.appendChild(tools);

    const gridEl = el('div', 'drumgrid');
    drums.forEach(t => {
      const row = el('div', 'drow' + (t.id === sel.id ? ' sel' : '') + (t.lockLane ? ' locked' : ''));
      row.dataset.id = t.id;
      const name = btn('dname', (t.lockLane ? '🔒 ' : '') + t.name, lockMode ? 'Lock / unlock this whole lane' : 'Select this lane', () => {
        if (lockMode) { Project.toggleLaneLock(t.id); return; }
        App.select(t.id);
      });
      row.appendChild(name);
      row.appendChild(soundSelect(t));
      row.appendChild(letterPicker(t, () => App.select(t.id)));
      row.appendChild(btn('dice', '🎲', `A new random pattern for ${t.name} ${NAMES[t.edit]} — press again for another. Locked steps stay; Undo takes it back`, () => randomLane(t)));
      const cells = el('div', 'dcells');
      const pat = t.patterns[t.edit];
      for (let i = 0; i < t.bars * SPB; i++) {
        const info = Project.stepInfo(pat[i]);
        const c = el('div', 'dcell' + (info ? ' on lv' + info.level : '') + (info && info.roll > 1 ? ' roll' : '') +
          (i % 4 === 0 ? ' beat' : '') + (i % SPB === 0 && i ? ' bar' : '') + (Project.stepLocked(t.id, t.edit, i) ? ' locked' : ''), info && info.roll > 1 ? '×' + info.roll : '');
        c.dataset.track = t.id;
        c.dataset.step = String(i);
        c.setAttribute('role', 'button');
        c.tabIndex = 0;
        c.setAttribute('aria-label', `${t.name} step ${i + 1}`);
        c.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') { e.preventDefault(); setDrum(t, i, targetFor(Project.pattern(t.id, t.edit)[i])); }
        });
        cells.appendChild(c);
      }
      row.appendChild(cells);
      gridEl.appendChild(row);
    });
    // Volume / left-right of each hit in the selected lane, lined up under the steps.
    const vrow = el('div', 'drow vrow');
    const vlab = el('div', 'dname vlabel', sel.name);
    vlab.title = 'These bars belong to the selected lane — click another lane\'s name to switch';
    vrow.appendChild(vlab);
    const vsw = el('div', 'lane-sound vswitch');
    vsw.appendChild(mixToggle());
    vrow.appendChild(vsw);
    const ghost = letterPicker(sel);
    ghost.style.visibility = 'hidden';
    vrow.appendChild(ghost);
    const ghostDice = btn('dice', '🎲', '', () => {});
    ghostDice.style.visibility = 'hidden'; ghostDice.tabIndex = -1;
    vrow.appendChild(ghostDice);
    const vcells = el('div', 'dcells vcells' + (mixMode === 'pan' ? ' pan' : ''));
    const vpat = sel.patterns[sel.edit];
    for (let i = 0; i < sel.bars * SPB; i++) {
      const info = Project.stepInfo(vpat[i]);
      const c = el('div', 'vcell' + (i % 4 === 0 ? ' beat' : '') + (i % SPB === 0 && i ? ' bar' : '') + (info ? ' has' : ''));
      c.dataset.step = String(i);
      c.appendChild(el('i'));
      paintMixCell(c, info ? info.vel : null, info ? info.pan : 0);
      vcells.appendChild(c);
    }
    vrow.appendChild(vcells);
    gridEl.appendChild(vrow);
    const drag = (e) => {
      const hit = document.elementFromPoint(e.clientX, e.clientY);
      const c = hit && hit.closest && hit.closest('.vcell');
      if (!c || !c.classList.contains('has') || !vcells.contains(c)) return;
      const i = +c.dataset.step, v = laneValue(e, c);
      Project.setStepMix(sel.id, sel.edit, i, mixMode === 'vel' ? { vel: v } : { pan: v });
      const info = Project.stepInfo(Project.pattern(sel.id, sel.edit)[i]);
      paintMixCell(c, info.vel, info.pan);
    };
    vcells.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      dragging = true;
      drag(e);
      const up = () => { window.removeEventListener('pointermove', drag); window.removeEventListener('pointerup', up); dragging = false; render(); };
      window.addEventListener('pointermove', drag);
      window.addEventListener('pointerup', up);
    });
    vcells.addEventListener('dblclick', (e) => {
      const c = e.target.closest('.vcell'); if (!c || !c.classList.contains('has')) return;
      Project.setStepMix(sel.id, sel.edit, +c.dataset.step, mixMode === 'vel' ? { vel: null } : { pan: 0 });
    });
    root.appendChild(gridEl);
    root.appendChild(el('p', 'hint vhint', mixHint()));
    root.appendChild(el('p', 'hint', 'Click or drag across steps to place hits. Each lane has its own A B C D, so the hats can change while the kick stays put. The timeline above decides which letter each lane plays, and when.'));
  }

  // Brush codes match Project.stepInfo: ones digit = level, tens = roll.
  const BRUSHES = [
    [2, 'Hit', 'A normal hit'],
    [3, 'Accent', 'A louder hit'],
    [1, 'Soft', 'A quiet ghost note'],
    [22, 'Roll ×2', 'Two quick hits in the step'],
    [32, 'Roll ×3', 'Three quick hits — the triplet trap roll'],
    [42, 'Roll ×4', 'Four quick hits']
  ];
  let drumBrush = 2;
  const codeOf = (v) => Project.codeOf(v);
  /** Clicking a step that already holds the brush clears it; anything else becomes the brush. */
  function targetFor(cur) { return codeOf(cur) === drumBrush ? false : drumBrush; }

  function setDrum(t, i, value) {
    if (Project.stepLocked(t.id, t.edit, i)) return;
    const p = Project.pattern(t.id, t.edit).slice();
    if (codeOf(p[i]) === codeOf(value)) return;
    p[i] = value;
    Project.setPatternSteps(t.id, t.edit, p);
    const info = Project.stepInfo(value);
    if (info && !Transport.isPlaying) {
      const ac = App.ensureAudio();
      if (!ac) return;
      const step = Transport.getState().secondsPerStep;
      for (let k = 0; k < info.roll; k++) DrumKits.hit(ac, Mixer.input(t.id), t.sound, ac.currentTime + k * step / info.roll, info.vel * 0.9);
    }
  }

  root.addEventListener('pointerdown', (e) => {
    const c = e.target.closest('.dcell');
    if (!c) return;
    e.preventDefault();
    const t = Project.track(c.dataset.track);
    const i = parseInt(c.dataset.step, 10);
    if (lockMode) { Project.toggleStepLock(t.id, t.edit, i); return; }
    if (Project.stepLocked(t.id, t.edit, i)) { App.msg('That step is locked. Turn on 🔒 Lock and click it to unlock.'); return; }
    const on = targetFor(Project.pattern(t.id, t.edit)[i]);
    drumPaint = { track: t.id, on, touch: e.pointerType === 'touch' };
    setDrum(t, i, on);
  });
  window.addEventListener('pointermove', (e) => {
    if (!drumPaint || drumPaint.touch) return;
    const hit = document.elementFromPoint(e.clientX, e.clientY);
    const c = hit && hit.closest && hit.closest('.dcell');
    if (!c || c.dataset.track !== drumPaint.track) return;
    setDrum(Project.track(drumPaint.track), parseInt(c.dataset.step, 10), drumPaint.on);
  });
  window.addEventListener('pointerup', () => { drumPaint = null; });

  // ── 🔒 Lock: while it's on, a click locks or unlocks instead of editing ──
  let lockMode = false;
  // ⬚ Select: drag a box around notes (or Shift-drag in any mode), then move them together.
  let selectMode = false;
  let selection = { key: '', keys: new Set() };     // notes picked in one pattern, as "step:pitch"
  const selFor = (t) => {
    const key = t.id + ':' + t.edit;
    if (selection.key !== key) selection = { key, keys: new Set() };
    return selection;
  };
  function lockButton(kind) {
    const b = btn('lockbtn' + (lockMode ? ' on' : ''), lockMode ? '🔒 Locking — done' : '🔒 Lock',
      kind === 'drum'
        ? 'Lock steps or whole lanes so nothing can change them. While on: click a step to lock it, click a lane\'s name to lock the lane.'
        : 'Lock notes or whole rows so nothing can change them. While on: click a note to lock it, click an empty spot or a row\'s key to lock that row.',
      () => {
        lockMode = !lockMode;
        App.msg(lockMode
          ? (kind === 'drum' ? 'Lock is on: click steps to lock or unlock them, or a lane name for the whole lane. Click 🔒 again when done.'
                             : 'Lock is on: click notes to lock or unlock them, or a row (an empty spot or its key) for the whole row. Click 🔒 again when done.')
          : 'Lock is off. Locked things stay locked — Clear, Copy, recording and Claude leave them alone.');
        render();
      });
    return b;
  }

  // ════════════════ piano roll ════════════════
  const RH = 14;   // row height

  function renderRoll(t) {
    const head = el('div', 'ed-head');
    head.appendChild(el('h3', null, t.name));
    const sound = el('select', 'tb-sel');
    sound.title = 'Which instrument this track plays';
    const groups = {};
    Instruments.list().forEach(i => { (groups[i.group] = groups[i.group] || []).push(i); });
    Object.keys(groups).forEach(g => {
      const og = document.createElement('optgroup'); og.label = g;
      groups[g].forEach(i => { const o = el('option', null, i.label); o.value = i.id; if (i.id === t.instrument) o.selected = true; og.appendChild(o); });
      sound.appendChild(og);
    });
    sound.addEventListener('change', () => { Project.setInstrument(t.id, sound.value); preview(Project.track(t.id), 60); });
    const sl = el('label', 'field inline', 'Sound ');
    sl.appendChild(sound);
    sl.appendChild(Preview.button(() => ({ instrument: sound.value })));
    head.appendChild(sl);
    head.appendChild(letterPicker(t));

    const len = el('select', 'tb-sel');
    len.title = 'How long this pattern is before it repeats';
    [1, 2, 4].forEach(b => { const o = el('option', null, `${b} bar${b === 1 ? '' : 's'}`); o.value = b; if (b === t.bars) o.selected = true; len.appendChild(o); });
    len.addEventListener('change', () => Project.setTrackBars(t.id, parseInt(len.value, 10)));
    const ll = el('label', 'field inline', 'Length ');
    ll.appendChild(len);
    head.appendChild(ll);

    const nl = el('select', 'tb-sel');
    nl.title = 'Length of a new note';
    const defLen = noteLen.get(t.id) || (t.instrument === '808' ? 1 : 4);
    [[1, '1/16'], [2, '1/8'], [4, '1/4'], [8, '1/2'], [16, '1 bar']].forEach(([v, lab]) => {
      const o = el('option', null, lab); o.value = v; if (v === defLen) o.selected = true; nl.appendChild(o);
    });
    nl.addEventListener('change', () => noteLen.set(t.id, parseInt(nl.value, 10)));
    const nll = el('label', 'field inline', 'New note ');
    nll.appendChild(nl);
    head.appendChild(nll);
    head.appendChild(btn('', 'Copy to…', 'Copy this pattern to another letter, or to another instrument', (e, b) => copyMenu(t, b, false)));
    head.appendChild(btn('micbtn', '\uD83C\uDFA4 Hum in', `Record yourself humming or singing into ${t.name} ${NAMES[t.edit]}: a count-in, then ${t.bars} bar${t.bars === 1 ? '' : 's'}. Your tune becomes the notes (headphones on)`, () => VoiceIn.fill(t.id)));
    head.appendChild(btn('dicebtn', '🎲 Random', Instruments.isKit && Instruments.isKit(t.instrument)
      ? `A new random beat on the drum rows of ${NAMES[t.edit]} — press again for another; Undo takes it back`
      : `New random notes for ${NAMES[t.edit]} in the song's key${Project.key() ? '' : ' (C minor until you pick a Key)'}: a tune, a bass line or chords, to suit the sound. Press again for another; Undo takes it back`,
      () => { if (typeof Randomize !== 'undefined') Project.setNotes(t.id, t.edit, Randomize.notes(t, Project.key())); }));
    head.appendChild(btn('', 'Transpose…', 'Move the notes of one bar, or all of them, up or down — an octave, a whole step, a half step', (e, b) => transposeMenu(t, b)));
    head.appendChild(btn('', 'Clear', `Empty ${NAMES[t.edit]} (locked notes stay)`, () => Project.clearPattern(t.id, t.edit)));
    head.appendChild(lockButton('roll'));
    head.appendChild(btn('selbtn' + (selectMode ? ' on' : ''), selectMode ? '\u2B1A Selecting \u2014 done' : '\u2B1A Select',
      'Pick several notes to move together. While on: drag a box around notes, or click one. (Shift-drag does the same any time.)', () => {
        selectMode = !selectMode;
        App.msg(selectMode
          ? 'Select is on: drag a box around some notes (Shift adds to what you picked), then use the buttons that appear — or drag the picked notes. Click \u2B1A again when done.'
          : 'Select is off: clicking places and deletes notes again.');
        render();
      }));

    // Key + chord helper: rows in the song's key are lit, and with Chords on a
    // click places the whole chord that fits the key from that note up.
    const keySel = el('select', 'tb-sel');
    keySel.title = 'The song\'s key — lights up the notes that fit';
    const off = el('option', null, 'No key'); off.value = ''; keySel.appendChild(off);
    ['minor', 'major'].forEach(sc => NOTE.forEach((nm, r) => {
      const o = el('option', null, `${nm} ${sc}`); o.value = r + ':' + sc; keySel.appendChild(o);
    }));
    const k = Project.key();
    keySel.value = k ? k.root + ':' + k.scale : '';
    keySel.addEventListener('change', () => {
      if (!keySel.value) Project.setKey(null);
      else { const [r, sc] = keySel.value.split(':'); Project.setKey({ root: +r, scale: sc }); }
    });
    const kl2 = el('label', 'field inline', 'Key ');
    kl2.appendChild(keySel);
    head.appendChild(kl2);
    if (!Instruments.isMono(t.instrument)) {
      head.appendChild(btn('chordbtn' + (chordMode ? ' on' : ''), 'Chords', 'Click places a 3-note chord that fits the key', () => {
        chordMode = !chordMode;
        if (chordMode && !Project.key()) App.msg('Chords on. Pick a Key so the chords fit the song — without one they are major chords.');
        render();
      }));
    }
    head.appendChild(characterField(t));
    root.appendChild(head);

    const notes = Project.pattern(t.id, t.edit);
    const keyPcs = scalePcs(Project.key());
    const steps = t.bars * SPB;
    let [lo, hi] = Instruments.range(t.instrument);
    const kit = Instruments.isKit && Instruments.isKit(t.instrument);   // a drum kit: one row per drum, named
    if (!kit) notes.forEach(n => { lo = Math.min(lo, n.m - 2); hi = Math.max(hi, n.m + 2); });
    const rows = hi - lo + 1;

    const scroll = el('div', 'roll' + (selectMode ? ' selecting' : ''));
    const avail = Math.max(320, (root.clientWidth || 800) - 60);
    const cw = Math.max(16, Math.min(44, Math.floor(avail / steps)));
    const slideRow = Instruments.hasSlide(t.instrument);
    const topH = 18;
    const SLIDE_H = slideRow ? 26 : 0;
    const inner = el('div', 'roll-inner');
    inner.style.width = (48 + steps * cw) + 'px';
    inner.style.height = (topH + rows * RH) + 'px';
    inner.style.setProperty('--cw', cw + 'px');
    scroll.appendChild(inner);

    // ruler (+ slide toggles for the 808), sticky at the top
    const ruler = el('div', 'roll-ruler');
    ruler.style.height = topH + 'px';
    for (let b = 0; b < t.bars; b++) {
      const lab = el('span', 'rbar', String(b + 1));
      lab.style.left = (48 + b * SPB * cw) + 'px';
      ruler.appendChild(lab);
    }
    inner.appendChild(ruler);

    const body = el('div', 'roll-body');
    body.style.top = topH + 'px';
    body.style.height = rows * RH + 'px';
    for (let m = hi; m >= lo; m--) {
      const inKey = keyPcs && !kit ? keyPcs.includes(((m % 12) + 12) % 12) : null;
      const r = el('div', 'rrow' + (kit ? ((hi - m) % 2 ? ' blk' : '') + ' kitrow' : (isBlack(m) ? ' blk' : '') + (m % 12 === 0 ? ' oct' : '')) + (Project.rowLocked(t.id, m) ? ' locked' : '') +
        (inKey === true ? ' inkey' : inKey === false ? ' outkey' : '') + (keyPcs && !kit && ((m % 12) + 12) % 12 === keyPcs[0] ? ' keyroot' : ''));
      r.style.top = (hi - m) * RH + 'px';
      const rowName = kit ? Instruments.rowLabel(t.instrument, m) : null;
      const k = el('div', 'rkey' + (kit ? ' kitkey' : ''), (Project.rowLocked(t.id, m) ? '🔒' : '') + (kit ? rowName : m % 12 === 0 ? noteName(m) : ''));
      k.title = (rowName || noteName(m)) + (Project.rowLocked(t.id, m) ? ' — locked row' : '');
      k.addEventListener('pointerdown', (e) => { e.stopPropagation(); if (lockMode) Project.toggleRowLock(t.id, m); else preview(t, m); });
      r.appendChild(k);
      body.appendChild(r);
    }
    const lane = el('div', 'roll-lane');
    lane.style.left = '48px';
    lane.style.width = steps * cw + 'px';
    lane.style.height = rows * RH + 'px';
    body.appendChild(lane);

    const ph = el('div', 'roll-playhead');
    ph.hidden = true;
    lane.appendChild(ph);

    const place = (n, d) => {
      d.style.left = n.s * cw + 'px';
      d.style.top = (hi - n.m) * RH + 1 + 'px';
      d.style.width = Math.max(4, n.l * cw - 2) + 'px';
      d.classList.toggle('slide', !!n.sl);
      d.classList.toggle('locked', Project.noteLocked(t.id, n));
      d.classList.toggle('picked', selFor(t).keys.has(n.s + ':' + n.m));
      d.title = `${(kit && Instruments.rowLabel(t.instrument, n.m)) || noteName(n.m)} · ${n.l} step${n.l === 1 ? '' : 's'}` + (n.sl ? ' · slides in' : '');
    };
    const noteEls = [];
    notes.forEach(n => {
      const d = el('div', 'rnote');
      d.appendChild(el('span', 'rgrip'));
      place(n, d);
      lane.appendChild(d);
      noteEls.push([n, d]);
    });
    inner.appendChild(body);

    // Note volume / left-right lane, under the notes and scrolling with them.
    const mixWrap = el('div', 'rmix');
    mixWrap.style.width = (48 + steps * cw) + 'px';
    const mlab = el('div', 'rmix-label');
    mlab.appendChild(el('span', null, mixMode === 'vel' ? 'Vol' : 'L·R'));
    mixWrap.appendChild(mlab);
    const mlane = el('div', 'rmix-lane' + (mixMode === 'pan' ? ' pan' : ''));
    mlane.style.left = '48px';
    mlane.style.width = steps * cw + 'px';
    mlane.style.setProperty('--cw', cw + 'px');
    const stems = new Map();
    notes.forEach(n => {
      if (stems.has(n.s)) return;
      const c = el('div', 'vcell has rstem');
      c.style.left = n.s * cw + 'px';
      c.style.width = Math.max(4, cw - 3) + 'px';
      c.appendChild(el('i'));
      paintMixCell(c, n.vel == null ? 0.85 : n.vel, n.pan || 0, 1);
      mlane.appendChild(c);
      stems.set(n.s, c);
    });
    mixWrap.appendChild(mlane);
    inner.style.height = (topH + rows * RH + 70 + SLIDE_H) + 'px';
    mixWrap.style.top = (topH + rows * RH + 6) + 'px';
    inner.appendChild(mixWrap);
    // Slide (the 808 glide): one S per note, at the bottom next to the volume lane.
    if (slideRow) {
      const srow = el('div', 'rslide');
      srow.style.width = (48 + steps * cw) + 'px';
      srow.style.top = (topH + rows * RH + 6 + 60) + 'px';
      const slab = el('div', 'rmix-label');
      slab.appendChild(el('span', null, 'Slide'));
      srow.appendChild(slab);
      const starts = new Map();
      notes.forEach(n => starts.set(n.s, (starts.get(n.s) || false) || n.sl));
      starts.forEach((on, s) => {
        const b = btn('slidebtn' + (on ? ' on' : ''), 'S', 'Slide into this note from the one before (it must follow straight on)', () => {
          const ns = Project.pattern(t.id, t.edit).map(n => n.s === s ? Object.assign({}, n, { sl: !on }) : n);
          Project.setNotes(t.id, t.edit, ns);
        });
        b.style.left = (48 + s * cw) + 'px';
        b.style.width = Math.max(14, cw - 2) + 'px';
        srow.appendChild(b);
      });
      inner.appendChild(srow);
    }
    const mdrag = (e) => {
      const r = mlane.getBoundingClientRect();
      const step = Math.floor((e.clientX - r.left) / cw);
      const c = stems.get(step);
      if (!c) return;
      const v = (() => {
        const k = 1 - Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
        if (mixMode === 'vel') return Math.max(0.05, Math.min(1, Math.round(k * 20) / 20));
        const p = Math.round((1 - k) * 40 - 20) / 20; return Math.abs(p) < 0.08 ? 0 : p;
      })();
      Project.pattern(t.id, t.edit).filter(n => n.s === step).forEach(n => Project.setNoteMix(t.id, t.edit, n.s, n.m, mixMode === 'vel' ? { vel: v } : { pan: v }));
      const n0 = Project.pattern(t.id, t.edit).find(n => n.s === step);
      paintMixCell(c, n0.vel == null ? 0.85 : n0.vel, n0.pan || 0, 1);
    };
    mlane.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      dragging = true;
      mdrag(e);
      const up = () => { window.removeEventListener('pointermove', mdrag); window.removeEventListener('pointerup', up); dragging = false; render(); };
      window.addEventListener('pointermove', mdrag);
      window.addEventListener('pointerup', up);
    });
    // The picked notes: highlighted, and a bar of ways to move them.
    const sel = selFor(t);
    const present = new Set(notes.map(n => n.s + ':' + n.m));
    sel.keys.forEach(k => { if (!present.has(k)) sel.keys.delete(k); });      // notes that no longer exist
    const picks = () => Array.from(sel.keys).map(k => { const [s0, m0] = k.split(':'); return { s: +s0, m: +m0 }; });
    const moveSel = (ds, dm, said) => {
      const r = Project.moveNotesBy(t.id, t.edit, picks(), ds, dm);
      if (r.moved) { sel.keys = new Set(r.keys); render(); }     // the move redrew with the old picks; draw again with the new
      const extra = (r.skippedLocked ? ` ${r.skippedLocked} locked stayed put.` : '') + (r.skippedRange ? ` ${r.skippedRange} would have gone off the edge, so stayed.` : '');
      App.msg(r.moved ? `Moved ${r.moved} note${r.moved === 1 ? '' : 's'} ${said}.${extra} Undo (Ctrl+Z) puts them back.` : `Nothing moved.${extra}`, !r.moved);
      if (!r.moved) render();
    };
    if (sel.keys.size) {
      const bar = el('div', 'ed-head selbar');
      bar.appendChild(el('b', null, `${sel.keys.size} note${sel.keys.size === 1 ? '' : 's'} picked`));
      [['\u25B2 Octave', 0, 12, 'up an octave'], ['\u25BC Octave', 0, -12, 'down an octave'],
       ['\u25B2 \u00BD', 0, 1, 'up a half step'], ['\u25BC \u00BD', 0, -1, 'down a half step'],
       ['\u25C0 Step', -1, 0, 'one step earlier'], ['Step \u25B6', 1, 0, 'one step later']].forEach(([label, ds, dm, said]) =>
        bar.appendChild(btn('mini', label, 'Move the picked notes ' + said, () => moveSel(ds, dm, said))));
      bar.appendChild(btn('mini danger', 'Delete', 'Remove the picked notes', () => {
        const gone = new Set(sel.keys);
        Project.setNotes(t.id, t.edit, Project.pattern(t.id, t.edit).filter(n => !gone.has(n.s + ':' + n.m)));
        sel.keys = new Set();
        App.msg(`Removed ${gone.size} note${gone.size === 1 ? '' : 's'}. Undo (Ctrl+Z) puts them back.`);
      }));
      bar.appendChild(btn('mini', 'Pick none', 'Let go of the selection', () => { sel.keys = new Set(); render(); }));
      root.appendChild(bar);
    }
    root.appendChild(scroll);
    const mrow = el('div', 'ed-head mixrow');
    mrow.appendChild(el('span', 'dim', 'Lane under the notes:'));
    mrow.appendChild(mixToggle());
    mrow.appendChild(el('span', 'hint', mixMode === 'vel'
      ? 'Drag a bar up or down to make that note louder or quieter (a chord moves together).'
      : 'Drag up for left, down for right; the middle line is centre.'));
    root.appendChild(mrow);
    root.appendChild(el('p', 'hint',
      'Click to add a note, drag right while adding to make it longer. Drag a note to move it, drag its right edge to resize, click it to delete.' +
      (slideRow ? ' The S buttons along the bottom make a note slide in from the one before — the 808 glide.' : '')));

    // Start scrolled to where the notes are (or the middle of the range).
    // The roll shows its whole range — no scrolling inside it.

    const pos = (e) => {
      const r = lane.getBoundingClientRect();
      return { step: Math.floor((e.clientX - r.left) / cw), m: hi - Math.floor((e.clientY - r.top) / RH), x: e.clientX - r.left };
    };

    // ── ⬚ select: a box picks notes; dragging a picked note moves all the picked ones ──
    function selectGesture(e, hitEl, p) {
      const keyOf = (n) => n.s + ':' + n.m;
      const add = e.shiftKey || e.ctrlKey || e.metaKey;
      const pair = hitEl && noteEls.find(x => x[1] === hitEl);
      if (pair && Project.noteLocked(t.id, pair[0])) { App.msg('That note is locked, so it can\'t be picked or moved.'); return; }
      const paint = () => noteEls.forEach(([n, d]) => d.classList.toggle('picked', sel.keys.has(keyOf(n))));
      const lr = lane.getBoundingClientRect();
      const x0 = e.clientX - lr.left, y0 = e.clientY - lr.top;
      dragging = true;

      if (pair) {
        // Click a note to pick it; drag a picked note to move every picked note.
        const n0 = pair[0];
        const wasPicked = sel.keys.has(keyOf(n0));
        if (!wasPicked) { if (!add) sel.keys = new Set(); sel.keys.add(keyOf(n0)); paint(); }
        const group = noteEls.filter(([n]) => sel.keys.has(keyOf(n)));
        const minS = Math.min(...group.map(([n]) => n.s)), maxEnd = Math.max(...group.map(([n]) => n.s + n.l));
        const minM = Math.min(...group.map(([n]) => n.m)), maxM = Math.max(...group.map(([n]) => n.m));
        let ds = 0, dm = 0, moved = false;
        const move = (ev) => {
          if (Math.abs(ev.clientX - e.clientX) > 3 || Math.abs(ev.clientY - e.clientY) > 3) moved = true;
          if (!moved) return;
          const q = pos(ev);
          ds = Math.max(-minS, Math.min(steps - maxEnd, q.step - p.step));
          dm = Math.max(lo - minM, Math.min(hi - maxM, q.m - p.m));
          group.forEach(([n, d]) => place({ s: n.s + ds, m: n.m + dm, l: n.l, sl: n.sl }, d));
        };
        const up = () => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
          dragging = false;
          if (moved && (ds || dm)) {
            const r = Project.moveNotesBy(t.id, t.edit, group.map(([n]) => ({ s: n.s, m: n.m })), ds, dm);
            if (r.moved) { sel.keys = new Set(r.keys); render(); preview(t, n0.m + dm); }
            else render();
          } else if (moved) render();
          else if (wasPicked && add) { sel.keys.delete(keyOf(n0)); render(); }      // shift-click a picked note: let it go
          else if (wasPicked && !add) { sel.keys = new Set([keyOf(n0)]); render(); } // click: just this one
          else render();
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        return;
      }

      // Empty space: draw a box.
      const base = add ? new Set(sel.keys) : new Set();
      const box = el('div', 'marquee');
      lane.appendChild(box);
      let drew = false;
      const inside = (n, bx) => {
        const left = n.s * cw, right = (n.s + n.l) * cw, top = (hi - n.m) * RH, bottom = top + RH;
        return right > bx.l && left < bx.r && bottom > bx.t && top < bx.b;
      };
      const move = (ev) => {
        const r = lane.getBoundingClientRect();
        const x1 = Math.max(0, Math.min(r.width, ev.clientX - r.left)), y1 = Math.max(0, Math.min(r.height, ev.clientY - r.top));
        const bx = { l: Math.min(x0, x1), r: Math.max(x0, x1), t: Math.min(y0, y1), b: Math.max(y0, y1) };
        if (bx.r - bx.l > 3 || bx.b - bx.t > 3) drew = true;
        box.style.left = bx.l + 'px'; box.style.top = bx.t + 'px';
        box.style.width = (bx.r - bx.l) + 'px'; box.style.height = (bx.b - bx.t) + 'px';
        const now = new Set(base);
        noteEls.forEach(([n]) => { if (!Project.noteLocked(t.id, n) && inside(n, bx)) now.add(keyOf(n)); });
        sel.keys = now;
        paint();
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        box.remove();
        dragging = false;
        if (!drew && !add) sel.keys = new Set();      // a plain click on empty space lets go
        render();
        if (sel.keys.size) App.msg(`${sel.keys.size} note${sel.keys.size === 1 ? '' : 's'} picked. Use the buttons above the grid, press \u2191 / \u2193 (Shift = octave), drag one of them, or Delete.`);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    }

    lane.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const live = Project.pattern(t.id, t.edit);
      const p = pos(e);
      const hitEl = e.target.closest('.rnote');
      if (lockMode) {
        const pair = hitEl && noteEls.find(x => x[1] === hitEl);
        if (pair) Project.toggleNoteLock(t.id, t.edit, pair[0].s, pair[0].m);
        else if (p.m >= lo && p.m <= hi) Project.toggleRowLock(t.id, p.m);
        return;
      }
      if (selectMode || e.shiftKey) { selectGesture(e, hitEl, p); return; }
      const lockedNote = hitEl && noteEls.find(x => x[1] === hitEl && Project.noteLocked(t.id, x[0]));
      if (lockedNote || (!hitEl && Project.rowLocked(t.id, p.m))) {
        App.msg((lockedNote ? 'That note is' : 'That row is') + ' locked. Turn on 🔒 Lock and click it to unlock.');
        return;
      }
      let mode, note, d, origin = { s: 0, m: 0, l: 0 }, moved = false;
      const mates = [];          // the other notes of a chord being drawn
      if (hitEl) {
        const pair = noteEls.find(x => x[1] === hitEl);
        note = pair[0]; d = pair[1];
        const r = hitEl.getBoundingClientRect();
        mode = e.clientX > r.right - 7 ? 'resize' : 'move';
        origin = { s: note.s, m: note.m, l: note.l };
      } else {
        if (p.step < 0 || p.step >= steps) return;
        mode = 'create';
        const len0 = noteLen.get(t.id) || (t.instrument === '808' ? 1 : 4);
        note = { s: p.step, m: p.m, l: Math.min(len0, steps - p.step), sl: false };
        live.push(note);
        d = el('div', 'rnote');
        d.appendChild(el('span', 'rgrip'));
        lane.appendChild(d);
        place(note, d);
        noteEls.push([note, d]);
        origin = { s: note.s, m: note.m, l: note.l };
        preview(t, note.m);
        if (chordMode && !Instruments.isMono(t.instrument)) {
          chordAbove(note.m, Project.key()).slice(1).forEach(m2 => {
            if (m2 > hi) return;
            const n2 = { s: note.s, m: m2, l: note.l, sl: false };
            live.push(n2);
            const d2 = el('div', 'rnote');
            d2.appendChild(el('span', 'rgrip'));
            lane.appendChild(d2);
            place(n2, d2);
            noteEls.push([n2, d2]);
            mates.push([n2, d2]);
            preview(t, m2);
          });
        }
      }
      dragging = true;
      const start = p;
      const move = (ev) => {
        const q = pos(ev);
        if (Math.abs(ev.clientX - e.clientX) > 3 || Math.abs(ev.clientY - e.clientY) > 3) moved = true;
        if (mode === 'move') {
          const ds = q.step - start.step, dm = q.m - start.m;
          const ns = Math.max(0, Math.min(steps - note.l, origin.s + ds));
          const nm = Math.max(lo, Math.min(hi, origin.m + dm));
          if (nm !== note.m) preview(t, nm);
          note.s = ns; note.m = nm;
        } else {
          // create / resize — stretch from the note's start
          const end = Math.max(note.s + 1, Math.min(steps, q.step + 1));
          note.l = mode === 'create' ? Math.max(origin.l, end - note.s) : end - note.s;
        }
        place(note, d);
        mates.forEach(([n2, d2]) => { n2.l = note.l; place(n2, d2); });
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        dragging = false;
        let next = Project.pattern(t.id, t.edit);
        if (mode === 'move' && !moved) next = next.filter(n => n !== note);     // a click deletes
        // A mono instrument plays one note at a time: a new note replaces any
        // other note starting on the same step.
        if (Instruments.isMono(t.instrument) && mode !== 'move') next = next.filter(n => n === note || n.s !== note.s);
        else if (Instruments.isMono(t.instrument) && moved) next = next.filter(n => n === note || n.s !== note.s);
        Project.setNotes(t.id, t.edit, next);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });

    roll = { t, cw, ph, steps };
  }
  let roll = null;
  let chordMode = false;

  const SCALES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };
  /** Pitch classes of the key, root first. */
  function scalePcs(k) {
    return k ? SCALES[k.scale].map(i => (i + k.root) % 12) : null;
  }
  /** The chord built up from a note: stacked thirds in the key, or a major triad. */
  function chordAbove(m, k) {
    if (!k) return [m, m + 4, m + 7];
    const pcs = scalePcs(k);
    const deg = pcs.indexOf(((m % 12) + 12) % 12);
    if (deg < 0) return [m, m + 4, m + 7];
    const up = (steps) => {
      let n = m, d = deg;
      for (let i = 0; i < steps; i++) { const nd = (d + 1) % 7; n += ((pcs[nd] - pcs[d]) + 12) % 12; d = nd; }
      return n;
    };
    return [m, up(2), up(4)];
  }

  // ════════════════ audio ════════════════
  function renderAudio(t) {
    const buf = Project.getAudio(t.audioId);
    const head = el('div', 'ed-head');
    head.appendChild(el('h3', null, t.name));
    const bars = el('div', 'sbars');
    bars.appendChild(btn('mini', '−', 'Loop fewer bars of it', () => Project.setTrackBars(t.id, t.bars - 1)));
    bars.appendChild(el('span', null, `${t.bars} bar${t.bars === 1 ? '' : 's'}`));
    bars.appendChild(btn('mini', '+', 'Loop more bars of it', () => Project.setTrackBars(t.id, t.bars + 1)));
    const bl = el('label', 'field inline', 'Loop length ');
    bl.appendChild(bars);
    head.appendChild(bl);
    const vol = el('input');
    vol.type = 'range'; vol.min = '0'; vol.max = '2'; vol.step = '0.05'; vol.value = String(t.gain == null ? 1 : t.gain);
    vol.title = 'Clip gain (the mixer fader is on top of this)';
    vol.addEventListener('input', () => { t.gain = parseFloat(vol.value); });
    const vl = el('label', 'field inline', 'Clip gain ');
    vl.appendChild(vol);
    head.appendChild(vl);
    // Keep in time: the clip remembers the tempo it was made at and is stretched (pitch kept) to the song's tempo.
    const kl = el('label', 'field inline keeptime', 'Keep in time ');
    const kc = el('input');
    kc.type = 'checkbox'; kc.checked = !!t.bpm;
    kc.title = 'Stays on the beat when you change the song\'s tempo: stretched or squeezed, pitch kept. Tick it while the clip sounds in time.';
    kc.addEventListener('change', () => Project.setClipTempo(t.id, kc.checked ? Project.bpm() : null));
    kl.appendChild(kc);
    if (t.bpm) {
      kl.appendChild(document.createTextNode(' made at '));
      const kn = el('input', 'num');
      kn.type = 'number'; kn.min = '20'; kn.max = '400'; kn.step = '0.1'; kn.value = String(t.bpm); kn.style.width = '5em';
      kn.title = 'The tempo this clip was made at. Change it if the clip came from a song at another tempo.';
      kn.addEventListener('change', () => { const v = parseFloat(kn.value); if (v >= 20 && v <= 400) Project.setClipTempo(t.id, v); });
      kl.appendChild(kn);
      kl.appendChild(document.createTextNode(' BPM'));
    }
    head.appendChild(kl);
    head.appendChild(btn('', '▶ Hear it', 'Play the clip once (with its polish and tuning)', () => {
      const ac = App.ensureAudio(); const b = Project.playbackAudio(t); if (!ac || !b) return;
      const s = ac.createBufferSource(); s.buffer = b; s.connect(Mixer.input(t.id)); s.start();
      s.stop(ac.currentTime + Math.min(b.duration, 30));
    }));
    root.appendChild(head);

    // Vocal chain: polish (a Character) + Tune (pitch correction).
    const vhead = el('div', 'ed-head voicehead');
    vhead.appendChild(characterField(t, 'Polish'));
    const tune = el('select', 'tb-sel tunesel');
    [['off', 'Off'], ['natural', 'Natural (gentle)'], ['hard', 'Hard (robot / T-Pain)']].forEach(([v, lab]) => {
      const o = el('option', null, lab); o.value = v; if ((t.tune || 'off') === v) o.selected = true; tune.appendChild(o);
    });
    tune.title = 'Pitch correction: pulls a voice onto the right notes. Natural keeps it human; Hard snaps instantly for the robotic effect.';
    tune.addEventListener('change', () => Project.setTune(t.id, tune.value));
    const tl = el('label', 'field inline', 'Tune ');
    tl.appendChild(tune);
    vhead.appendChild(tl);
    const k = Project.key();
    vhead.appendChild(el('span', 'hint', t.tune
      ? (k ? `Tuning to ${['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'][k.root]} ${k.scale}.` : 'No key set — tunes to the nearest note. Set a Key in any piano roll to keep it in key.')
      : 'Polish = a vocal chain (cleanup, "s" control, compression, presence). Tune = pitch correction.'));
    root.appendChild(vhead);

    const wrap = el('div', 'wave');
    const cv = document.createElement('canvas');
    wrap.appendChild(cv);
    const ph = el('div', 'roll-playhead');
    ph.hidden = true;
    wrap.appendChild(ph);
    root.appendChild(wrap);
    const info = el('p', 'hint');
    root.appendChild(info);

    if (!buf) { info.textContent = 'This clip\'s audio hasn\'t loaded (or was never saved).'; return; }
    const st = Transport.getState();
    const barSec = st.secondsPerStep * st.stepsPerBar;
    const f = Project.clipStretch(t);
    info.textContent = `${buf.duration.toFixed(1)} seconds of audio · ${(buf.duration * f / barSec).toFixed(1)} bars at ${st.bpm} BPM. ` +
      (Math.abs(f - 1) > 0.001 ? `Kept in time: made at ${t.bpm} BPM, played ${f > 1 ? 'stretched' : 'squeezed'} to ${st.bpm} (same pitch). ` : '') +
      'It loops every ' + t.bars + ' bar' + (t.bars === 1 ? '' : 's') + ' from the start of each section. ' +
      'Move, stretch or copy it on the timeline above, like any other instrument.';
    const shown = Project.playbackAudio(t) || buf;     // the stretched copy when Keep in time is on, so bar lines match
    requestAnimationFrame(() => drawWave(cv, shown, t.bars, barSec));
    audioView = { t, ph, barSec, wrap };
  }
  let audioView = null;

  function drawWave(cv, buf, bars, barSec) {
    const W = Math.max(300, cv.parentElement.clientWidth);
    const H = 140;
    const dpr = window.devicePixelRatio || 1;
    cv.width = W * dpr; cv.height = H * dpr;
    cv.style.width = W + 'px'; cv.style.height = H + 'px';
    const g = cv.getContext('2d');
    g.scale(dpr, dpr);
    const css = getComputedStyle(document.documentElement);
    const span = bars * barSec;                       // seconds shown
    const covered = Math.min(1, buf.duration / span);
    g.fillStyle = 'rgba(0,0,0,0.25)';
    g.fillRect(0, 0, W, H);
    // the part of the loop length the clip doesn't fill
    if (covered < 1) { g.fillStyle = 'rgba(184,80,62,0.12)'; g.fillRect(W * covered, 0, W * (1 - covered), H); }
    // waveform: min/max per pixel column, mixed to mono
    const chans = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c));
    const per = (span * buf.sampleRate) / W;
    g.fillStyle = css.getPropertyValue('--amber') || '#d99a3a';
    for (let x = 0; x < W * covered; x++) {
      const a = Math.floor(x * per), b = Math.min(chans[0].length, Math.floor((x + 1) * per));
      let mn = 1, mx = -1;
      for (let i = a; i < b; i += Math.max(1, Math.floor((b - a) / 64))) {
        let v = 0; chans.forEach(ch => { v += ch[i]; }); v /= chans.length;
        if (v < mn) mn = v; if (v > mx) mx = v;
      }
      if (mx < mn) continue;
      const y1 = H / 2 - mx * H * 0.46, y2 = H / 2 - mn * H * 0.46;
      g.fillRect(x, y1, 1, Math.max(1, y2 - y1));
    }
    // bar and beat lines
    for (let b = 0; b <= bars * 4; b++) {
      const x = Math.round(b / (bars * 4) * W) + 0.5;
      g.strokeStyle = b % 4 === 0 ? 'rgba(233,225,204,0.45)' : 'rgba(233,225,204,0.10)';
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke();
      if (b % 4 === 0 && b < bars * 4) {
        g.fillStyle = 'rgba(233,225,204,0.75)';
        g.font = '11px Courier New, monospace';
        g.fillText('bar ' + (b / 4 + 1), x + 4, 13);
        g.fillStyle = css.getPropertyValue('--amber') || '#d99a3a';
      }
    }
  }

  // ════════════════ dispatch ════════════════
  /** Where every scrolled box in the editor sits, so a re-render can put it back.
   *  Without this, each click on a step rebuilt the grid scrolled to the far left. */
  function saveScroll() {
    const boxes = [];
    root.querySelectorAll('.drumgrid, .roll, .wavewrap, .wave-scroll').forEach((el2, i) => boxes.push([el2.className.split(' ')[0], i, el2.scrollLeft, el2.scrollTop]));
    const panel = document.getElementById('editorPanel');
    return { boxes, px: panel ? panel.scrollLeft : 0, py: panel ? panel.scrollTop : 0, wy: window.scrollY, h: root.offsetHeight };
  }
  function restoreScroll(k) {
    const panel = document.getElementById('editorPanel');
    if (panel) { panel.scrollLeft = k.px; panel.scrollTop = k.py; }
    const found = {};
    root.querySelectorAll('.drumgrid, .roll, .wavewrap, .wave-scroll').forEach((el2) => {
      const c = el2.className.split(' ')[0]; const n = found[c] = (found[c] || 0);
      const hit = k.boxes.filter(b => b[0] === c)[n];
      found[c]++;
      if (hit) { el2.scrollLeft = hit[2]; el2.scrollTop = hit[3]; }
    });
  }

  function render() {
    if (window.BHS_TVHOST) return;            // hidden inside the TV app: never seen, never drawn
    if (dragging) return;
    const kept = lastRendered && current === App.selected() ? saveScroll() : null;
    // Hold the height while rebuilding, so the page doesn't jump either.
    if (kept) root.style.minHeight = kept.h + 'px';
    roll = null; audioView = null;
    root.innerHTML = '';
    const t = Project.track(App.selected());
    current = t ? t.id : null;
    renderTitle(t);
    if (!t) { root.appendChild(el('p', 'hint', 'Click an instrument\'s name in the timeline above to edit it here.')); return; }
    root.appendChild(explainer(t));
    if (t.kind === 'drum') renderDrums(t);
    else if (t.kind === 'synth') renderRoll(t);
    else renderAudio(t);
    lastRendered = t.id + ':' + t.edit;
    if (kept) { restoreScroll(kept); root.style.minHeight = ''; }
  }

  /** "Editing [Kick ▾]" — jump straight to any instrument from here. */
  function renderTitle(t) {
    const title = document.getElementById('editorTitle');
    const sub = document.getElementById('editorSub');
    if (!title) return;
    title.innerHTML = '';
    title.appendChild(document.createTextNode('Editing '));
    const sel = el('select', 'tb-sel edpick');
    sel.title = 'Pick which instrument to edit';
    Project.tracks().forEach(x => { const o = el('option', null, x.name); o.value = x.id; if (t && x.id === t.id) o.selected = true; sel.appendChild(o); });
    sel.addEventListener('change', () => App.select(sel.value));
    title.appendChild(sel);
    sub.textContent = !t ? '' : t.kind === 'audio' ? '— the recorded/uploaded clip' :
      `— WHAT it plays (pattern ${NAMES[t.edit]})`;
  }

  /** One plain sentence on how this editor relates to the timeline. */
  function explainer(t) {
    const p = el('div', 'explain');
    const L = NAMES[t.edit];
    if (t.kind === 'drum') {
      p.innerHTML = `<b>Drum machine.</b> Every drum is its own row. The squares are sixteenth notes — <b>lit = it hits</b>. ` +
        `You're looking at each row's pattern <b>${L}</b> (or the letter lit beside it). The <b>timeline above</b> decides <b>when</b> each pattern plays; this decides <b>what</b> it plays. ` +
        `A row's name flashes when it sounds.`;
    } else if (t.kind === 'synth') {
      p.innerHTML = `<b>Piano roll for ${t.name}.</b> Up/down is the note (keyboard on the left), left-to-right is time. ` +
        `<b>Click</b> to add a note, <b>drag</b> right while adding to make it longer, <b>drag</b> a note to move it, <b>click</b> a note to delete it. ` +
        `This is pattern <b>${L}</b>; the <b>timeline above</b> decides when it plays.`;
    } else {
      p.innerHTML = `<b>Audio clip.</b> This is real recorded sound. It loops every ${t.bars} bar${t.bars === 1 ? '' : 's'}; ` +
        `the <b>timeline above</b> decides where it plays.`;
    }
    return p;
  }
  let lastRendered = '';

  // A drum row's name flashes when that drum sounds.
  Sequencer.onHit((ids) => {
    ids.forEach(id => {
      const b = root.querySelector(`.drow[data-id="${CSS.escape(id)}"] .dname`);
      if (!b) return;
      b.classList.remove('hit'); void b.offsetWidth; b.classList.add('hit');
      clearTimeout(b._t); b._t = setTimeout(() => b.classList.remove('hit'), 140);
    });
  });

  // Playheads
  let lastDrumStep = null;
  Transport.onVisualStep((ev) => {
    const e = { bar: ev.bar, stepInBar: ev.stepInBar, songMode: Project.mode() === 'song' };
    const t = Project.track(current);
    if (!t) return;
    if (t.kind === 'drum') {
      if (lastDrumStep) lastDrumStep.forEach(c => c.classList.remove('playing'));
      lastDrumStep = [];
      root.querySelectorAll('.drow').forEach(row => {
        const lt = Project.track(row.dataset.id);
        if (!lt) return;
        const p = Sequencer.trackPosition(lt, e);
        if (p.v !== lt.edit) return;
        const c = row.querySelector(`.dcell[data-step="${p.idx % (lt.bars * SPB)}"]`);
        if (c) { c.classList.add('playing'); lastDrumStep.push(c); }
      });
    } else if (t.kind === 'synth' && roll) {
      const p = Sequencer.trackPosition(t, e);
      roll.ph.hidden = p.v !== t.edit;
      roll.ph.style.left = (p.idx % roll.steps) * roll.cw + 'px';
    } else if (t.kind === 'audio' && audioView) {
      const p = Sequencer.trackPosition(t, e);
      const frac = ((p.idx / SPB) % t.bars) / t.bars;
      audioView.ph.hidden = p.v < 0;
      audioView.ph.style.left = frac * audioView.wrap.clientWidth + 'px';
    }
  });
  Transport.onStateChange(s => {
    if (s.playing) return;
    root.querySelectorAll('.dcell.playing').forEach(c => c.classList.remove('playing'));
    if (roll) roll.ph.hidden = true;
    if (audioView) audioView.ph.hidden = true;
  });

  window.addEventListener('keydown', (e) => {
    if (!selection.keys.size || !roll) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (['input', 'textarea', 'select'].includes(tag) || e.target.isContentEditable || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = roll.t && Project.track(roll.t.id);
    if (!t || selection.key !== t.id + ':' + t.edit) return;
    const picks = () => Array.from(selection.keys).map(k => { const [s0, m0] = k.split(':'); return { s: +s0, m: +m0 }; });
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const dm = (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 12 : 1);
      const r = Project.moveNotesBy(t.id, t.edit, picks(), 0, dm);
      if (r.moved) { selection.keys = new Set(r.keys); render(); }
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      const gone = new Set(selection.keys);
      Project.setNotes(t.id, t.edit, Project.pattern(t.id, t.edit).filter(n => !gone.has(n.s + ':' + n.m)));
      selection.keys = new Set();
    } else if (e.key === 'Escape') {
      selection.keys = new Set(); render();
    }
  });

  Project.on((reason, d) => {
    if (['pattern', 'live', 'sound', 'tracks', 'load', 'audio', 'mode', 'swing', 'key', 'tune', 'cliptempo'].includes(reason)) render();
    else if (reason === 'character' && !ownChar) render();
  });
  App.on((k) => { if (k === 'select') render(); });
  let rz = null;
  window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(render, 150); });
})();
