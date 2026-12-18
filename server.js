// Minimal static + API server for Rhythm Shop — no framework, so Railway
// deploy stays a single `node server.js` with zero extra dependencies.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { handleStudioAssist } = require('./studio-assist');
const { handleTv } = require('./tv-relay');
const { createTvMore } = require('./tv-more');

const PORT = process.env.PORT || 8080;
const ROOT = path.join(__dirname, 'public');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
const tvMore = createTvMore(DATA_DIR);

const MIME = {
  '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.webmanifest': 'application/manifest+json',
  '.apk': 'application/vnd.android.package-archive', '.ps1': 'text/plain; charset=utf-8', '.pdf': 'application/pdf'
};

// ── The password ────────────────────────────────────────────────────────
// Set APP_PASSWORD on the server and the whole app (pages, saved songs, audio,
// Ask Claude) needs it; leave it unset and the app is open, as before. One
// password, one owner: songs he opens from his own sheet music or MIDI files
// live in his library behind it, not on a public page.
// The cookie is an HMAC of the password, so changing the password signs every
// device out. No lockout; a wrong guess just waits a second.
const APP_PASSWORD = process.env.APP_PASSWORD || '';
const AUTH_COOKIE = 'rs_auth';
const AUTH_MAX_AGE = 60 * 60 * 24 * 365;   // a year: it's his phone and his laptop
// Reachable without the password: the login page and what it needs to draw,
// the install bits (a phone fetches them on its own), the health check, and /apps/
// (the StudioView TV app and its installer: a window onto this site, nothing private;
// the laptop's installer fetches them with no browser cookie).
const OPEN_PATHS = new Set(['/login.html', '/api/login', '/api/logout', '/css/base.css', '/manifest.webmanifest',
  '/sw.js', '/js/pwa.js', '/favicon.ico']);

function authToken() {
  return crypto.createHmac('sha256', APP_PASSWORD).update('rhythm-shop-login-v1').digest('hex');
}
function readCookies(req) {
  const out = {};
  String(req.headers.cookie || '').split(';').forEach(part => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}
function sameSecret(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
// A Claude session or script sends the same password in an X-Studio-Key header instead of
// signing in (Draft Studio does the same). It is the password, so it opens exactly what the
// sign-in page opens; a wrong one waits a second, like a wrong sign-in.
function studioKey(req) { return String(req.headers['x-studio-key'] || ''); }
function isAuthed(req) {
  if (!APP_PASSWORD) return true;
  const k = studioKey(req);
  if (k && sameSecret(k, APP_PASSWORD)) return true;
  const c = readCookies(req)[AUTH_COOKIE];
  return !!c && sameSecret(c, authToken());
}
function authCookie(req, value, maxAge) {
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  return `${AUTH_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

async function handleLogin(req, res) {
  let pw = '';
  try {
    const raw = await readBody(req);
    pw = (String(req.headers['content-type'] || '').includes('json') ? JSON.parse(raw || '{}').password
      : new URLSearchParams(raw).get('password')) || '';
  } catch (_) { /* treated as a wrong password */ }
  if (!APP_PASSWORD || sameSecret(pw, APP_PASSWORD)) {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': authCookie(req, authToken(), AUTH_MAX_AGE) });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  setTimeout(() => {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'That password is not right.' }));
  }, 1000);
}

function loginRequired(req, res, urlObj) {
  const p = urlObj.pathname;
  if (p.startsWith('/api/')) {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Sign in first.', login: true }));
  } else if (p === '/' || p.endsWith('.html')) {
    res.writeHead(302, { Location: '/login.html?next=' + encodeURIComponent(p + urlObj.search), 'Cache-Control': 'no-store' });
    res.end();
  } else {
    res.writeHead(401, { 'Content-Type': 'text/plain' });
    res.end('Sign in first.');
  }
}

// Binary-safe. The text reader below concatenates chunks onto a string, which
// silently mangles PCM — every byte that isn't valid UTF-8 becomes U+FFFD and
// the audio comes back as noise. Loop uploads must use this one.
function readBinaryBody(req, limitBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > limitBytes) { req.destroy(); reject(new Error('Payload too large')); return; }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => {
      data += chunk;
      if (data.length > 1e6) { req.destroy(); reject(new Error('Payload too large')); }
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

// "Ask a music question" — a plain-language helper for a beginner. It explains,
// it never plays the part for them. Kept deliberately small: short answers,
// no tools, and the client throttles + daily-caps calls.
const PRACTICE_TUTOR_PROMPT = `You are a friendly, patient music teacher helping a beginner (around 11-13)
who is learning the flute or piano with a practice app. Answer their question in plain, encouraging
language a kid understands. Keep it to 2-4 short sentences. Use everyday words, not jargon (or explain the
jargon). If they ask something off-topic or not about music/practice, gently say you can only help with
music questions. Never tell them to give up. Do not use markdown formatting — just plain sentences.`;

async function handlePracticeAssist(req, res) {
  const key = process.env.ANTHROPIC_API_KEY;

  if (req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ available: !!key }));
    return;
  }
  if (!key) {
    res.writeHead(503, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'The question helper is not switched on.' }));
    return;
  }
  try {
    const body = JSON.parse((await readBody(req)) || '{}');
    const question = String(body.question || '').slice(0, 300).trim();
    const ctx = body.context && typeof body.context === 'object' ? body.context : {};
    if (!question) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Ask me something first.' }));
      return;
    }
    const model = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5';
    const apiRes = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model,
        max_tokens: 400,
        system: PRACTICE_TUTOR_PROMPT,
        messages: [{
          role: 'user',
          content: `(They are practising the ${ctx.instrument || 'flute'}` +
            (ctx.currentNote ? `, currently on the note ${ctx.currentNote}` : '') +
            `.)\n\nQuestion: ${question}`,
        }],
      }),
    });
    if (!apiRes.ok) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'The helper had trouble answering. Try again in a minute.' }));
      return;
    }
    const data = await apiRes.json();
    const text = (data.content || []).filter(b => b.type === 'text').map(b => b.text).join(' ').trim();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ answer: text || 'Hmm, I lost my train of thought — ask me again?' }));
  } catch (e) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Something went wrong. Try again in a minute.' }));
  }
}

function modeFile(mode) {
  const safe = mode.replace(/[^a-z0-9_-]/gi, '');
  return path.join(DATA_DIR, `${safe}.json`);
}

function readModeStore(mode) {
  try {
    const raw = fs.readFileSync(modeFile(mode), 'utf8');
    return JSON.parse(raw);
  } catch (e) {
    return {};
  }
}

function writeModeStore(mode, store) {
  fs.writeFileSync(modeFile(mode), JSON.stringify(store, null, 2));
}

const PROJECT_DIR = path.join(DATA_DIR, 'projects');
const AUDIO_DIR = path.join(DATA_DIR, 'audio');
// Every time a saved track is replaced, the version it replaced is kept here
// (project-history/<name>/<timestamp>.json, the newest HISTORY_KEEP of them),
// so a save over the wrong name can always be taken back. Not listed as a track.
const HISTORY_DIR = path.join(DATA_DIR, 'project-history');
const HISTORY_KEEP = 10;
const MAX_AUDIO_BYTES = 150 * 1024 * 1024;   // a long recording kept as MP3 is ~20 MB; as WAV it would be ~10x that

function safeName(n) {
  return String(n || '').replace(/[^a-z0-9 _-]/gi, '').trim().slice(0, 64);
}

function ensureDirs() {
  if (!fs.existsSync(PROJECT_DIR)) fs.mkdirSync(PROJECT_DIR, { recursive: true });
  if (!fs.existsSync(AUDIO_DIR)) fs.mkdirSync(AUDIO_DIR, { recursive: true });
}

/** Before a track is replaced, keep what it was (unless nothing changed). */
function keepOldVersion(name, file, nextText) {
  try {
    if (!fs.existsSync(file)) return;
    const prev = fs.readFileSync(file, 'utf8');
    const strip = (t) => t.replace(/"savedAt":\s*"[^"]*",?/, '');
    if (strip(prev) === strip(nextText)) return;                 // a re-save with no changes
    const dir = path.join(HISTORY_DIR, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${Date.now()}.json`), prev);
    fs.readdirSync(dir).filter(f => /^\d+\.json$/.test(f)).sort((a, b) => parseInt(b, 10) - parseInt(a, 10))
      .slice(HISTORY_KEEP).forEach(f => { try { fs.unlinkSync(path.join(dir, f)); } catch (_) { /* gone already */ } });
  } catch (e) { console.error('history:', e.message); }   // never block a save over a backup
}

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

/**
 * Projects are JSON plus sidecar WAVs, never one document.
 * Recorded loops are megabytes of PCM; base64 in JSON inflates them ~33% and
 * would make every save rewrite the whole thing.
 *
 *   /api/projects                        GET  -> { names }
 *   /api/projects/:name                  GET  -> project JSON
 *                                        POST -> save project JSON
 *                                        DELETE
 *   /api/projects/:name/audio/:slot      GET  -> WAV bytes
 *                                        POST -> store WAV bytes
 */
async function handleProjects(req, res, urlObj) {
  ensureDirs();
  const parts = urlObj.pathname.split('/').filter(Boolean); // api, projects, name?, 'audio', slot?
  const name = parts[2] ? safeName(decodeURIComponent(parts[2])) : null;
  const isAudio = parts[3] === 'audio';
  const slot = parts[4] != null ? String(parseInt(parts[4], 10)) : null;
  const isVersions = parts[3] === 'versions';

  if (req.method === 'GET' && !name) {
    const names = fs.existsSync(PROJECT_DIR)
      ? fs.readdirSync(PROJECT_DIR).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5))
      : [];
    return json(res, 200, { names });
  }

  if (!name) return json(res, 400, { error: 'Missing or invalid project name.' });

  if (isVersions) {
    const dir = path.join(HISTORY_DIR, name);
    if (req.method !== 'GET') return json(res, 405, { error: 'Method not allowed.' });
    if (!parts[4]) {
      const versions = fs.existsSync(dir)
        ? fs.readdirSync(dir).filter(f => /^\d+\.json$/.test(f)).map(f => f.slice(0, -5)).sort((a, b) => b - a)
          .map(id => ({ id, savedAt: new Date(+id).toISOString() }))
        : [];
      return json(res, 200, { name, versions });
    }
    const id = String(parts[4]).replace(/[^0-9]/g, '');
    const vfile = path.join(dir, `${id}.json`);
    if (!id || !fs.existsSync(vfile)) return json(res, 404, { error: 'No such version.' });
    try {
      return json(res, 200, { name, id, data: JSON.parse(fs.readFileSync(vfile, 'utf8')) });
    } catch (e) {
      return json(res, 500, { error: 'That version is corrupt.' });
    }
  }

  if (isAudio) {
    if (slot == null || !/^\d+$/.test(slot)) return json(res, 400, { error: 'Bad slot.' });
    const file = path.join(AUDIO_DIR, `${name}__${slot}.wav`);

    if (req.method === 'GET') {
      if (!fs.existsSync(file)) return json(res, 404, { error: 'No audio for that slot.' });
      const buf = fs.readFileSync(file);
      // Clips are kept as the file they came in as (WAV or MP3): say which.
      const isMp3 = buf.length > 3 && (buf.slice(0, 3).toString() === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0));
      res.writeHead(200, { 'Content-Type': isMp3 ? 'audio/mpeg' : 'audio/wav', 'Content-Length': buf.length });
      return res.end(buf);
    }
    if (req.method === 'POST') {
      try {
        const body = await readBinaryBody(req, MAX_AUDIO_BYTES);
        fs.writeFileSync(file, body);
        return json(res, 200, { ok: true, bytes: body.length });
      } catch (e) {
        return json(res, 413, { error: e.message });
      }
    }
    if (req.method === 'DELETE') {
      if (fs.existsSync(file)) fs.unlinkSync(file);
      return json(res, 200, { ok: true });
    }
    return json(res, 405, { error: 'Method not allowed.' });
  }

  const file = path.join(PROJECT_DIR, `${name}.json`);

  if (req.method === 'GET') {
    if (!fs.existsSync(file)) return json(res, 404, { error: 'Not found.' });
    try {
      return json(res, 200, { name, data: JSON.parse(fs.readFileSync(file, 'utf8')) });
    } catch (e) {
      return json(res, 500, { error: 'Project file is corrupt.' });
    }
  }

  if (req.method === 'POST') {
    try {
      const raw = await readBody(req);
      const body = JSON.parse(raw || '{}');
      const next = JSON.stringify(body.data ?? body, null, 2);
      keepOldVersion(name, file, next);
      fs.writeFileSync(file, next);
      return json(res, 200, { ok: true });
    } catch (e) {
      return json(res, 400, { error: 'Invalid request body.' });
    }
  }

  if (req.method === 'DELETE') {
    if (fs.existsSync(file)) fs.unlinkSync(file);
    if (fs.existsSync(AUDIO_DIR)) {
      fs.readdirSync(AUDIO_DIR)
        .filter(f => f.startsWith(name + '__'))
        .forEach(f => fs.unlinkSync(path.join(AUDIO_DIR, f)));
    }
    return json(res, 200, { ok: true });
  }

  return json(res, 405, { error: 'Method not allowed.' });
}

async function handlePatterns(req, res, urlObj) {
  const parts = urlObj.pathname.split('/').filter(Boolean); // ['api','patterns', mode?, name?]
  const mode = parts[2];
  const name = parts[3] ? decodeURIComponent(parts[3]) : null;

  if (!mode || !/^[a-z0-9_-]+$/i.test(mode)) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Missing or invalid mode.' }));
    return;
  }

  if (req.method === 'GET' && !name) {
    const store = readModeStore(mode);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ names: Object.keys(store) }));
    return;
  }

  if (req.method === 'GET' && name) {
    const store = readModeStore(mode);
    if (!(name in store)) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found.' }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ name, data: store[name] }));
    return;
  }

  if (req.method === 'POST' && name) {
    try {
      const raw = await readBody(req);
      const body = JSON.parse(raw || '{}');
      const store = readModeStore(mode);
      store[name] = body.data;
      writeModeStore(mode, store);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid request body.' }));
    }
    return;
  }

  if (req.method === 'DELETE' && name) {
    const store = readModeStore(mode);
    delete store[name];
    writeModeStore(mode, store);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  res.writeHead(405, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Method not allowed.' }));
}

const server = http.createServer((req, res) => {
  // A malformed request target (e.g. "//") makes the URL constructor throw,
  // and an uncaught throw in this handler takes the whole process down — one
  // stray request would end the app. Answer 400 instead.
  let urlObj;
  try {
    urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  } catch (e) {
    res.writeHead(400, { 'Content-Type': 'text/plain' });
    res.end('Bad Request');
    return;
  }

  // Health check for Railway — cheap, no disk/network touch, always 200 when up.
  if (urlObj.pathname === '/health' || urlObj.pathname === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', dataDir: DATA_DIR }));
    return;
  }

  // Short addresses to type on a phone or a laptop (the page itself still asks for the password)
  const SHORT = { '/flute': '/tv-flute.html', '/flute-manual': '/manual.html#flute-part', '/flute-hero-manual.pdf': '/rhythm-shop-manual.pdf', '/mic': '/flute-mic.html', '/manual': '/manual.html', '/guitar': '/guitar.html', '/studio': '/studio.html', '/practice': '/practice.html' };
  if (SHORT[urlObj.pathname.replace(/\/$/, '').toLowerCase()]) {
    const [to, frag] = SHORT[urlObj.pathname.replace(/\/$/, '').toLowerCase()].split('#');      // keep ?query before a #part
    res.writeHead(302, { Location: to + urlObj.search + (frag ? '#' + frag : ''), 'Cache-Control': 'no-store' });
    res.end();
    return;
  }

  if (req.method === 'POST' && urlObj.pathname === '/api/login') { handleLogin(req, res); return; }
  if (urlObj.pathname === '/api/logout') {
    res.writeHead(302, { Location: '/login.html', 'Set-Cookie': authCookie(req, '', 0), 'Cache-Control': 'no-store' });
    res.end();
    return;
  }
  if (urlObj.pathname === '/api/auth-status') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ required: !!APP_PASSWORD, signedIn: isAuthed(req) }));
    return;
  }
  if (!OPEN_PATHS.has(urlObj.pathname) && !urlObj.pathname.startsWith('/icons/')
      && !urlObj.pathname.startsWith('/apps/') && !isAuthed(req)) {
    if (studioKey(req)) setTimeout(() => loginRequired(req, res, urlObj), 1000);
    else loginRequired(req, res, urlObj);
    return;
  }

  // BHS StudioView: the TV screen and the Studio tab on the PC talk through here.
  if (handleTv(req, res, urlObj)) return;
  // More on the TV: the build planner's and note block maker's saved data, and the phone camera's hands.
  if (tvMore(req, res, urlObj)) return;

  if (req.method === 'POST' && urlObj.pathname === '/api/studio-assist') {
    handleStudioAssist(req, res, readBody);
    return;
  }

  if (urlObj.pathname === '/api/practice-assist' && (req.method === 'GET' || req.method === 'POST')) {
    handlePracticeAssist(req, res);
    return;
  }

  if (urlObj.pathname.startsWith('/api/projects')) {
    handleProjects(req, res, urlObj);
    return;
  }

  if (urlObj.pathname.startsWith('/api/patterns')) {
    handlePatterns(req, res, urlObj);
    return;
  }

  let reqPath = decodeURIComponent(urlObj.pathname);
  if (reqPath === '/') reqPath = '/index.html';
  // Browsers and the TV app ask for /favicon.ico on every page; there is none, so hand them the app icon.
  if (reqPath === '/favicon.ico') reqPath = '/icons/icon-192.png';
  const filePath = path.join(ROOT, reqPath);

  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('404 Not Found');
      return;
    }
    const ext = path.extname(filePath);
    const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
    // Instrument recordings never change under the same name — let browsers keep them.
    if (reqPath.startsWith('/samples/')) headers['Cache-Control'] = 'public, max-age=2592000';
    if (reqPath.startsWith('/apps/')) headers['Cache-Control'] = 'no-cache';
    res.writeHead(200, headers);
    res.end(data);
  });
});

server.listen(PORT, () => console.log(`Rhythm Shop serving on port ${PORT}`));
