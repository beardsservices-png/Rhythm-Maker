// tv-more.js — server side of "More on the TV" (Dec 2026): the Minecraft build planner, the note block
// song maker, the rhythm game and hand control, all played on the TV with the DualShock.
//
//  /api/kv            GET  -> { app: 'mc-tools', data: { key: value } }   everything the planner / note block maker keep
//  /api/kv/:key       PUT  (JSON body) save one key · DELETE remove it
//      Same shape as the vrlike server's, so the build planner's own sync code works here unchanged: builds made
//      on the phone show on the TV. Stored in DATA_DIR/mc-kv.json.
//  /api/hands/:room   GET  -> Server-Sent Events: the hands the phone sees, as they arrive (the TV listens)
//                     POST -> one frame of hands from the phone's camera (small JSON), passed straight on
//      Nothing is stored: a frame goes to whoever is listening and is gone. The room is the 4-letter code the
//      TV shows, so the phone talks to that TV.
//  /api/ear/:room     the same, for Flute Hero (Dec 2026): the phone's microphone hears the flute and sends
//                     what pitch it hears (a few numbers, ~25 times a second); the TV listens. Its own rooms,
//                     so a hands phone and a flute phone never cross.
//
// Both sit behind the app password like every other /api/ route.

const fs = require('fs');
const path = require('path');

const KV_MAX = 8 * 1024 * 1024;           // one key (a build with a picture in it is the biggest)
const HANDS_MAX = 8 * 1024;               // one frame of hands
const ROOM = /^[A-Z0-9]{4,8}$/;
const KEY = /^[A-Za-z0-9_.:\-]{1,120}$/;

function json(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}
function readLimited(req, max) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', c => { size += c.length; if (size > max) { reject(new Error('Payload too large')); req.destroy(); return; } chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function createTvMore(dataDir) {
  const kvFile = path.join(dataDir, 'mc-kv.json');
  let kv = {};
  try { kv = JSON.parse(fs.readFileSync(kvFile, 'utf8')) || {}; } catch (_) { kv = {}; }
  let saveT = null;
  function saveKv() {                     // a burst of saves (dragging a piece) writes the file once
    clearTimeout(saveT);
    saveT = setTimeout(() => {
      const tmp = kvFile + '.tmp';
      fs.writeFile(tmp, JSON.stringify(kv), err => { if (!err) fs.rename(tmp, kvFile, () => {}); else console.error('[tv-more] kv save', err.message); });
    }, 400);
  }

  const rooms = new Map();                // room -> Set of SSE responses
  function listen(room, req, res) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 2000\n\n');
    let set = rooms.get(room); if (!set) rooms.set(room, set = new Set());
    set.add(res);
    const beat = setInterval(() => { try { res.write(': keep-alive\n\n'); } catch (_) { /* closed */ } }, 20000);
    req.on('close', () => { clearInterval(beat); set.delete(res); if (!set.size) rooms.delete(room); });
  }

  /** Returns true when it answered the request. */
  return function handle(req, res, urlObj) {
    const p = urlObj.pathname;
    if (p === '/api/kv' && req.method === 'GET') { json(res, 200, { app: 'mc-tools', data: kv }); return true; }
    let m = p.match(/^\/api\/kv\/([^/]+)$/);
    if (m) {
      const key = decodeURIComponent(m[1]);
      if (!KEY.test(key)) { json(res, 400, { error: 'Bad key' }); return true; }
      if (req.method === 'PUT') {
        readLimited(req, KV_MAX).then(raw => { kv[key] = JSON.parse(raw); saveKv(); json(res, 200, { ok: true }); })
          .catch(e => json(res, e.message === 'Payload too large' ? 413 : 400, { error: e.message }));
        return true;
      }
      if (req.method === 'DELETE') { delete kv[key]; saveKv(); json(res, 200, { ok: true }); return true; }
      if (req.method === 'GET') { json(res, 200, { value: kv[key] === undefined ? null : kv[key] }); return true; }
    }
    m = p.match(/^\/api\/(hands|ear)\/([^/]+)$/);
    if (m) {
      const code = m[2].toUpperCase(), room = (m[1] === 'ear' ? 'ear:' : '') + code;
      if (!ROOM.test(code)) { json(res, 400, { error: 'Bad room code' }); return true; }
      if (req.method === 'GET') { listen(room, req, res); return true; }
      if (req.method === 'POST') {
        readLimited(req, HANDS_MAX).then(raw => {
          JSON.parse(raw);                                  // only pass on what parses
          const set = rooms.get(room);
          if (set) set.forEach(r => { try { r.write('data: ' + raw.replace(/\n/g, ' ') + '\n\n'); } catch (_) { /* closed */ } });
          json(res, 200, { ok: true, tvs: set ? set.size : 0 });
        }).catch(e => json(res, e.message === 'Payload too large' ? 413 : 400, { error: e.message }));
        return true;
      }
    }
    return false;
  };
}

module.exports = { createTvMore };
