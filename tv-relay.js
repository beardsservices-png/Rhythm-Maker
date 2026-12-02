// tv-relay.js — BHS StudioView: passes messages between the Studio tab on the PC
// (the "host": it owns the song, the sequencer and the sound) and TV screens.
//
// The song lives in the Studio page in the browser, not on this server, so the
// server only relays: Server-Sent Events go down to each side, POSTs come up.
// No new dependency, works through Railway's proxy, and it sits behind the app
// password like every other /api/ route. Protocol: BHS_STUDIOVIEW_PROTOCOL.md.

const crypto = require('crypto');

const PROTOCOL = 1;
const MAX_TV_BODY = 64 * 1024;               // a TV sends one command; a full piano-roll pattern is the biggest
const MAX_HOST_BODY = 4 * 1024 * 1024;       // the host sends whole-song snapshots
const HEARTBEAT_MS = 20000;

// Every command a TV may send. Each one maps to a real Studio operation in
// public/js/studio-tv-link.js; anything else is refused here, before the host.
const TV_COMMANDS = new Set([
  'state.get', 'catalog.get',
  'project.list', 'project.open', 'project.template', 'project.continue', 'project.save',
  'project.setKit', 'project.setSwing', 'project.undo', 'project.redo',
  'transport.play', 'transport.stop', 'transport.toggle', 'transport.setBpm', 'transport.setClick', 'song.record',
  'pattern.paste', 'voice.start', 'voice.stop',
  'transport.setMode', 'transport.loopSection',
  'mixer.setVolume', 'mixer.setSend', 'fx.set', 'drums.setStepVol', 'pattern.randomize', 'mixer.setPan', 'mixer.setMaster', 'mixer.setMute', 'mixer.setSolo', 'mixer.clearSolo',
  'track.add', 'track.remove', 'track.move', 'track.setInstrument', 'track.setDrumSound', 'track.setBars', 'track.preview',
  'pattern.select', 'pattern.edit', 'pattern.clear', 'pattern.copy',
  'drums.toggleStep', 'drums.setStep',
  'notes.set',
  'arrange.setCells',
  'section.setTrack', 'section.add', 'section.duplicate', 'section.remove', 'section.move', 'section.setBars', 'section.rename'
]);
const HOST_TYPES = new Set(['state.full', 'state.update', 'command.result']);
const CLIENT_ID = /^[A-Za-z0-9_-]{6,64}$/;
const REQUEST_ID = /^[A-Za-z0-9_.:-]{1,64}$/;

let host = null;                 // { id, res }
const tvs = new Map();           // client id -> res
let lastState = null;            // last state.full message from the host (object)

function sse(res, msg) {
  try { res.write('data: ' + JSON.stringify(msg) + '\n\n'); } catch (_) { /* closed */ }
}
function toTvs(msg) { tvs.forEach(res => sse(res, msg)); }
function hostStatus() { return { v: PROTOCOL, type: 'host.status', connected: !!host }; }
function json(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}
function fail(requestId, code, message) {
  return { v: PROTOCOL, type: 'command.result', requestId: requestId || null, ok: false, error: { code, message } };
}

function readLimited(req, max) {
  return new Promise((resolve) => {
    let size = 0; const chunks = []; let over = false;
    req.on('data', c => {
      size += c.length;
      if (size > max) { over = true; return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(over ? null : Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => resolve(null));
  });
}

function openStream(req, res, role, id) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-store',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.write(': connected\n\n');
  const beat = setInterval(() => { try { res.write(': ping\n\n'); } catch (_) {} }, HEARTBEAT_MS);

  if (role === 'host') {
    // One host at a time: the Studio tab that switched TV on last.
    if (host && host.id !== id) { sse(host.res, { v: PROTOCOL, type: 'host.replaced' }); try { host.res.end(); } catch (_) {} }
    host = { id, res };
    lastState = null;
    sse(res, { v: PROTOCOL, type: 'hello', role, tvClients: tvs.size });
    toTvs(hostStatus());
  } else {
    tvs.set(id, res);
    sse(res, { v: PROTOCOL, type: 'hello', role, hostConnected: !!host });
    if (lastState) sse(res, lastState);
    if (host) sse(host.res, { v: PROTOCOL, type: 'tv.count', tvClients: tvs.size });
  }

  req.on('close', () => {
    clearInterval(beat);
    if (role === 'host') {
      if (host && host.id === id && host.res === res) { host = null; lastState = null; toTvs(hostStatus()); }
    } else if (tvs.get(id) === res) {
      tvs.delete(id);
      if (host) sse(host.res, { v: PROTOCOL, type: 'tv.count', tvClients: tvs.size });
    }
  });
}

async function handleSend(req, res, role, id) {
  const raw = await readLimited(req, role === 'host' ? MAX_HOST_BODY : MAX_TV_BODY);
  if (raw == null) return json(res, 413, fail(null, 'TOO_LARGE', 'That message is too large.'));
  let msg;
  try { msg = JSON.parse(raw); } catch (_) { return json(res, 400, fail(null, 'BAD_JSON', 'That message is not valid JSON.')); }
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return json(res, 400, fail(null, 'BAD_MESSAGE', 'Expected a JSON object.'));
  if (msg.v !== PROTOCOL) return json(res, 400, fail(msg.requestId, 'BAD_VERSION', `Protocol version must be ${PROTOCOL}.`));

  if (role === 'host') {
    if (!host || host.id !== id) return json(res, 409, fail(null, 'NOT_HOST', 'Another Studio tab is the TV host now.'));
    if (!HOST_TYPES.has(msg.type)) return json(res, 400, fail(null, 'BAD_TYPE', 'Unknown message type.'));
    if (msg.type === 'command.result') {
      const to = tvs.get(msg.to);
      delete msg.to;
      if (to) sse(to, msg);
    } else {
      if (msg.type === 'state.full') lastState = msg;
      toTvs(msg);
    }
    return json(res, 200, { ok: true });
  }

  // From a TV: one command.
  const rid = msg.requestId;
  if (msg.type !== 'command') return json(res, 400, fail(rid, 'BAD_TYPE', 'A TV may only send commands.'));
  if (typeof rid !== 'string' || !REQUEST_ID.test(rid)) return json(res, 400, fail(null, 'BAD_REQUEST_ID', 'Every command needs a requestId.'));
  if (typeof msg.command !== 'string' || !TV_COMMANDS.has(msg.command)) return json(res, 400, fail(rid, 'UNKNOWN_COMMAND', 'That command is not supported.'));
  if (msg.payload != null && (typeof msg.payload !== 'object' || Array.isArray(msg.payload))) return json(res, 400, fail(rid, 'BAD_PAYLOAD', 'payload must be an object.'));
  if (msg.expectedRevision != null && !Number.isInteger(msg.expectedRevision)) return json(res, 400, fail(rid, 'BAD_PAYLOAD', 'expectedRevision must be a whole number.'));
  if (!tvs.has(id)) return json(res, 409, fail(rid, 'NOT_CONNECTED', 'Open the event stream before sending commands.'));
  if (!host) return json(res, 503, fail(rid, 'HOST_OFFLINE', 'The Studio on the PC is not connected. Open BHS Studio and switch TV on.'));

  sse(host.res, { v: PROTOCOL, type: 'command', from: id, requestId: rid, command: msg.command,
                  expectedRevision: msg.expectedRevision == null ? null : msg.expectedRevision, payload: msg.payload || {} });
  return json(res, 202, { ok: true, relayed: true });
}

/** Handles /api/tv/*. Returns true if it answered. Must run after the password check. */
// How the sound keeps up when the Studio runs on the TV itself: the TV posts a few
// numbers while it plays and they land in the server log ("[tv-report] ..."), so a
// session can read whether that TV is fast enough without anyone at the TV.
const REPORT_NUM = ['steps', 'late', 'lateMaxMs', 'lookaheadMs', 'sampleRate', 'baseLatencyMs', 'outputLatencyMs',
  'glitches', 'glitchMs', 'longTasks', 'longestTaskMs', 'tracks', 'bpm', 'seconds', 'viewW', 'viewH', 'dpr'];
const REPORT_STR = ['where', 'state', 'reason', 'ua', 'layout'];
function handleReport(req, res) {
  let raw = '';
  req.on('data', (c) => { raw += c; if (raw.length > 4096) req.destroy(); });
  req.on('end', () => {
    let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return json(res, 400, { ok: false }); }
    const out = {};
    REPORT_NUM.forEach(k => { if (typeof body[k] === 'number' && isFinite(body[k])) out[k] = Math.round(body[k] * 100) / 100; });
    REPORT_STR.forEach(k => { if (typeof body[k] === 'string') out[k] = body[k].slice(0, 200); });
    if (typeof body.playing === 'boolean') out.playing = body.playing;
    if (typeof body.inApp === 'boolean') out.inApp = body.inApp;
    console.log('[tv-report] ' + JSON.stringify(out));
    res.writeHead(204); res.end();
  });
}

function handleTv(req, res, urlObj) {
  const p = urlObj.pathname;
  if (!p.startsWith('/api/tv/')) return false;
  const role = urlObj.searchParams.get('role');
  const id = urlObj.searchParams.get('client') || '';

  if (req.method === 'GET' && p === '/api/tv/health') {
    json(res, 200, { ok: true, protocolVersion: PROTOCOL, hostConnected: !!host, tvClients: tvs.size });
    return true;
  }
  if (req.method === 'GET' && p === '/api/tv/bootstrap') {
    json(res, 200, { protocolVersion: PROTOCOL, app: 'BHS Studio', commands: [...TV_COMMANDS],
                     hostConnected: !!host, state: lastState ? lastState.payload : null,
                     revision: lastState ? lastState.revision : null });
    return true;
  }
  if (req.method === 'POST' && p === '/api/tv/report') { handleReport(req, res); return true; }
  if (role !== 'host' && role !== 'tv') { json(res, 400, fail(null, 'BAD_ROLE', 'role must be host or tv.')); return true; }
  if (!CLIENT_ID.test(id)) { json(res, 400, fail(null, 'BAD_CLIENT', 'client must be 6–64 letters, digits, - or _.')); return true; }
  if (req.method === 'GET' && p === '/api/tv/stream') { openStream(req, res, role, id); return true; }
  if (req.method === 'POST' && p === '/api/tv/send') { handleSend(req, res, role, id); return true; }
  json(res, 404, fail(null, 'NOT_FOUND', 'No such TV route.'));
  return true;
}

module.exports = { handleTv, TV_COMMANDS, PROTOCOL, _newId: () => crypto.randomBytes(8).toString('hex') };
