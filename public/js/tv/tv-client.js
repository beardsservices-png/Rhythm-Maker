// tv-client.js — BHS StudioView: talks to the Studio tab on the PC through the
// server relay. Events come down (EventSource), commands go up (POST), one at a
// time, each carrying the song revision it was made against. Nothing is queued
// while disconnected: an edit made against an old picture of the song is refused.

const TvClient = (() => {
  const V = 1;
  const clientId = 'tv-' + Math.random().toString(36).slice(2, 12);
  const listeners = new Set();
  let es = null;
  let state = null;
  let revision = null;
  let hostConnected = false;
  let streamOpen = false;
  let retryMs = 1000;
  let seq = 0;
  let inFlight = null;                 // { id, resolve, timer }

  function emit(kind, detail) { listeners.forEach(fn => { try { fn(kind, detail); } catch (e) { console.error(e); } }); }
  function on(fn) { listeners.add(fn); return () => listeners.delete(fn); }

  function connect() {
    if (es) es.close();
    es = new EventSource(`/api/tv/stream?role=tv&client=${clientId}`);
    es.onopen = () => { streamOpen = true; retryMs = 1000; emit('conn'); };
    es.onmessage = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch (_) { return; }
      if (m.v !== V) return;
      if (m.type === 'hello') { hostConnected = !!m.hostConnected; emit('conn'); }
      else if (m.type === 'host.status') {
        hostConnected = !!m.connected;
        if (!hostConnected) { state = null; revision = null; }
        emit('conn'); emit('state');
      } else if (m.type === 'state.full') {
        state = m.payload; revision = m.revision; hostConnected = true;
        emit('conn'); emit('state');
      } else if (m.type === 'state.update' && state) {
        state[m.scope] = m.payload;
        if (m.revision != null) revision = Math.max(revision || 0, m.revision);
        emit(m.scope === 'transport' ? 'transport' : 'state');
      } else if (m.type === 'command.result') settle(m);
    };
    es.onerror = () => {
      // EventSource retries on its own, but a 401 (signed out) or a dead server
      // closes it for good — back off and try again ourselves.
      streamOpen = false; emit('conn');
      if (es.readyState === EventSource.CLOSED) {
        setTimeout(connect, retryMs);
        retryMs = Math.min(retryMs * 2, 15000);
      }
    };
  }

  function settle(m) {
    if (!inFlight || m.requestId !== inFlight.id) return;
    clearTimeout(inFlight.timer);
    const done = inFlight; inFlight = null;
    if (m.revision != null) revision = Math.max(revision || 0, m.revision);
    done.resolve(m);
  }

  /** Send one command. Resolves with the command.result (ok true/false). */
  function send(command, payload, opts) {
    if (inFlight) return Promise.resolve({ ok: false, error: { code: 'BUSY', message: 'Still waiting for the last change.' } });
    if (!streamOpen) return Promise.resolve({ ok: false, error: { code: 'DISCONNECTED', message: 'Reconnecting — editing is paused.' } });
    if (!hostConnected) return Promise.resolve({ ok: false, error: { code: 'HOST_OFFLINE', message: 'Open BHS Studio on the PC and press TV.' } });
    const id = clientId + '-' + (++seq);
    const msg = { v: V, type: 'command', requestId: id, command, payload: payload || {} };
    if (opts && opts.edit) msg.expectedRevision = revision;
    return new Promise((resolve) => {
      inFlight = { id, resolve, timer: setTimeout(() => settle({ requestId: id, ok: false, error: { code: 'TIMEOUT', message: 'The Studio did not answer.' } }), (opts && opts.timeout) || 6000) };
      fetch(`/api/tv/send?role=tv&client=${clientId}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(msg)
      }).then(async r => {
        if (r.status === 202) return;                    // the answer comes down the stream
        let body = null; try { body = await r.json(); } catch (_) {}
        settle(body && body.type === 'command.result' ? Object.assign(body, { requestId: id })
          : { requestId: id, ok: false, error: { code: 'HTTP_' + r.status, message: r.status === 401 ? 'Signed out — sign in on the TV again.' : 'The server refused that.' } });
      }).catch(() => settle({ requestId: id, ok: false, error: { code: 'NETWORK', message: 'Could not reach the server.' } }));
    });
  }

  return {
    connect, on, send,
    state: () => state, revision: () => revision,
    status: () => (!streamOpen ? 'offline' : hostConnected ? (state ? 'connected' : 'waiting') : 'host-offline'),
    busy: () => !!inFlight
  };
})();
