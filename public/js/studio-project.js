// studio-project.js — save, open and start over.
//
// A project is JSON plus sidecar WAVs: recorded takes and uploaded files are
// megabytes of audio, and base64 inside JSON would inflate them and rewrite
// the whole file on every save. The JSON names each clip by its audio id; the
// audio goes up and comes back separately. (Uploads are now saved too — the
// old sample timeline forgot them on reload.)
//
// Projects saved by the old studio still open: Project.restore() converts
// them, and their mixer strips keep their old ids so the faders land right.

(function () {
  const $ = (id) => document.getElementById(id);
  const listEl = $('projList');
  const nameIn = $('projName');
  const saveBtn = $('saveBtn');
  if (!saveBtn) return;

  function collect() {
    return Object.assign(Project.serialize(), {
      savedAt: new Date().toISOString(),
      mixer: Mixer.serialize(),
      fx: Effects.serialize()
    });
  }

  // The name of the saved track that is open right now. Saving under THIS name just
  // updates it; saving under any other name that already exists asks first.
  let loadedName = '';

  // Audio clips are saved as the file they came in as (an MP3 stays an MP3), not re-made into a WAV:
  // a 7-minute piece is ~7 MB as MP3 and ~75 MB as WAV. `originals` holds those bytes per clip;
  // `synced` remembers which clips the server already has under which name, so Save does not
  // send a long recording again every time. Clips with no original (a recorded take) are sent as WAV.
  const originals = new Map();          // audioId -> { bytes: ArrayBuffer, type }
  const synced = new Set();             // "name|audioId"
  window.__bhsKeepOriginal = (audioId, bytes, type) => { originals.set(audioId, { bytes, type }); };
  const cleanName = (n) => String(n || '').replace(/[^a-z0-9 _-]+/gi, ' ').replace(/\s+/g, ' ').trim().slice(0, 64);

  async function savedNames() {
    try { return ((await (await fetch('/api/projects')).json()).names) || []; } catch (_) { return []; }
  }

  /** asCopy: always ask for a name, starting from "<current> copy", so the original is never touched. */
  // quiet: { name, replace } from StudioView — the name was chosen and any replace
  // was confirmed on the TV, so nothing pops up on a PC nobody is sitting at.
  async function save(asCopy, quiet) {
    let name = cleanName(quiet && quiet.name ? quiet.name : nameIn.value);
    if (quiet && !name) return false;
    if (!quiet && (asCopy === true || !name)) {
      const start = asCopy === true && name ? name + ' copy' : '';
      name = cleanName(prompt(asCopy === true ? 'Save a copy as…' : 'Name this track', start));
      if (!name) return;
    }
    if (name !== loadedName && !(quiet && quiet.replace) && (await savedNames()).includes(name)) {
      if (quiet) return false;
      if (!confirm(`"${name}" is already saved. Replace it?\n\n(Its old version is kept — Open → ⟲ brings it back. To keep both, press Cancel and use Save as… with a new name.)`)) return;
    }
    nameIn.value = name;
    saveBtn.disabled = true;
    App.msg('Saving…');
    try {
      const data = collect();
      const res = await fetch('/api/projects/' + encodeURIComponent(name), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data })
      });
      if (!res.ok) throw new Error('the server refused it (' + res.status + ')');

      const ids = new Set(Project.tracks().filter(t => t.kind === 'audio').map(t => t.audioId));
      let uploaded = 0, failed = 0;
      for (const id of ids) {
        const buf = Project.getAudio(id);
        if (!buf) continue;
        if (synced.has(name + '|' + id)) continue;                 // the server already has this one
        const orig = originals.get(id);
        const up = await fetch(`/api/projects/${encodeURIComponent(name)}/audio/${id}`, {
          method: 'POST',
          headers: { 'Content-Type': orig ? (orig.type || 'application/octet-stream') : 'audio/wav' },
          body: orig ? new Blob([orig.bytes], { type: orig.type || 'application/octet-stream' }) : WavCodec.toBlob(buf)
        });
        if (up.ok) { uploaded++; synced.add(name + '|' + id); } else failed++;
      }
      if (failed) App.msg(`Saved "${name}", but ${failed} audio clip${failed === 1 ? '' : 's'} could not be sent (too big for the server?). They will not be there next time you open it.`, true);
      loadedName = name;
      if (!failed) App.msg(`Saved "${name}"` + (uploaded ? ` with ${uploaded} audio clip${uploaded === 1 ? '' : 's'}.` : '.'));
      nameIn.dispatchEvent(new Event('change'));
      return name;
    } catch (e) {
      App.msg('Could not save: ' + e.message, true);
      if (quiet) throw e;
    } finally {
      saveBtn.disabled = false;
    }
  }

  async function load(name, versionId) {
    App.msg('Opening…');
    try {
      const res = await fetch('/api/projects/' + encodeURIComponent(name) + (versionId ? '/versions/' + versionId : ''));
      if (!res.ok) throw new Error('not found');
      const { data } = await res.json();
      if (Transport.isPlaying) Transport.stop();
      const ctx = App.ensureAudio();
      originals.clear(); synced.clear();                // clips belong to ONE open track
      Project.restore(data);
      window.dispatchEvent(new CustomEvent('bhs:apply-fx', { detail: { fx: data.fx || Effects.serialize() } }));
      if (data.mixer) { Mixer.restore(data.mixer); window.dispatchEvent(new CustomEvent('bhs:mixer-restored')); }

      let restored = 0;
      for (const t of Project.tracks().filter(x => x.kind === 'audio')) {
        if (Project.getAudio(t.audioId)) continue;
        try {
          const a = await fetch(`/api/projects/${encodeURIComponent(name)}/audio/${t.audioId}`);
          if (!a.ok) continue;
          const bytes = await a.arrayBuffer();
          Project.setAudio(t.audioId, await WavCodec.decode(ctx, bytes));      // WAV or MP3: the browser's own decoder
          originals.set(t.audioId, { bytes, type: a.headers.get('Content-Type') || 'audio/wav' });
          if (!versionId) synced.add(name + '|' + t.audioId);                   // the server already has it under this name
          restored++;
        } catch (_) { /* one missing clip shouldn't fail the whole load */ }
      }
      if (versionId) {
        // An older version opens as its own new name, so saving it can't replace the newer one by accident.
        loadedName = '';
        nameIn.value = cleanName(name + ' older');
        App.select(Project.tracks()[0] && Project.tracks()[0].id);
        App.msg(`Opened an older version of "${name}" as "${nameIn.value}". Press Save to keep it — "${name}" itself is untouched.`);
        return;
      }
      loadedName = name;
      nameIn.value = name;
      App.select(Project.tracks()[0] && Project.tracks()[0].id);
      App.msg(`Opened "${name}"` + (restored ? ` with ${restored} audio clip${restored === 1 ? '' : 's'}.` : '.'));
    } catch (e) {
      App.msg('Could not open: ' + e.message, true);
    }
  }

  async function remove(name) {
    if (!confirm(`Delete "${name}" from the server? This can't be undone.`)) return;
    await fetch('/api/projects/' + encodeURIComponent(name), { method: 'DELETE' });
    App.msg(`Deleted "${name}".`);
    refresh();
  }

  async function refresh() {
    listEl.innerHTML = '';
    try {
      const res = await fetch('/api/projects');
      const { names } = await res.json();
      if (!names || !names.length) { listEl.textContent = 'Nothing saved yet.'; return; }
      names.sort((a, b) => a.localeCompare(b)).forEach(n => {
        const row = document.createElement('div');
        row.className = 'projrow';
        const b = document.createElement('button');
        b.className = 'menuitem';
        b.textContent = n;
        b.addEventListener('click', () => { $('openMenu').hidden = true; load(n); });
        const h = document.createElement('button');
        h.className = 'mini';
        h.textContent = '\u27F2';
        h.title = 'Older versions of this track';
        h.addEventListener('click', async (e) => {
          e.stopPropagation();
          let versions = [];
          try { versions = ((await (await fetch('/api/projects/' + encodeURIComponent(n) + '/versions')).json()).versions) || []; } catch (_) { /* offline */ }
          if (!versions.length) { App.msg(`"${n}" has no older versions yet — one is kept each time it is replaced.`); return; }
          $('openMenu').hidden = true;
          App.menu($('openBtn'), [{ heading: `Older versions of ${n}` }].concat(versions.map(v => ({
            label: new Date(v.savedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
            act: () => load(n, v.id)
          }))));
        });
        const x = document.createElement('button');
        x.className = 'mini danger';
        x.textContent = '×';
        x.title = 'Delete';
        x.addEventListener('click', () => remove(n));
        row.appendChild(b); row.appendChild(h); row.appendChild(x);
        listEl.appendChild(row);
      });
    } catch (e) {
      listEl.textContent = 'Could not reach the server.';
    }
  }

  saveBtn.addEventListener('click', () => save());
  $('saveAsBtn').addEventListener('click', () => save(true));
  nameIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
  nameIn.addEventListener('input', () => { /* typing a different name makes Save a new copy */ });
  $('openBtn').addEventListener('click', (e) => { refresh(); App.togglePop($('openMenu'), e.currentTarget); });
  $('newProjBtn').addEventListener('click', () => {
    $('openMenu').hidden = true;
    StartScreen.show(true);
  });

  // Ctrl/Cmd+S saves.
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
  });

  // Starting something new (a template, a song file, a blank) is not the open track any more.
  window.addEventListener('bhs:new-project', () => { loadedName = ''; originals.clear(); synced.clear(); });
  window.__bhsCollect = collect;
  window.__bhsLoad = load;
  window.__bhsSave = (opts) => save(false, opts || {});
})();
