// tv-client.js — BHS StudioView: talks to the Studio that holds the song.
//
// Two places it can run:
//  · 'pc' — the Studio tab on the PC (its TV button pressed), through the server
//    relay: events come down (EventSource), commands go up (POST). Sound: the PC.
//  · 'tv' — a Studio running hidden on this TV, in a frame of this page
//    (studio.html?tvhost=1). Same messages, handed over in the page. Sound: the TV.
//
// Commands go one at a time, each carrying the song revision it was made against.
// Nothing is queued while disconnected: an edit made against an old picture of the
// song is refused.

const TvClient = (() => {
  const V = 1;
  const clientId = 'tv-' + Math.random().toString(36).slice(2, 12);
  const listeners = new Set();
  let where = 'pc';
  let es = null;
  let frame = null;
  let state = null;
  let revision = null;
  let hostConnected = false;
  let streamOpen = false;
  let retryMs = 1000;
  let seq = 0;
  let inFlight = null;                 // { id, resolve, timer }

  function emit(kind, detail) { listeners.forEach(fn => { try { fn(kind, detail); } catch (e) { console.error(e); } }); }
  function on(fn) { listeners.add(fn); return () => listeners.delete(fn); }

  /** One message from the host (or the relay), as JSON text. */
  function handle(data) {
    let m; try { m = JSON.parse(data); } catch (_) { return; }
    if (!m || m.v !== V) return;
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
  }

  function connect() {
    if (where === 'tv') return connectLocal();
    if (es) es.close();
    es = new EventSource(`/api/tv/stream?role=tv&client=${clientId}`);
    const mine = es;
    es.onopen = () => { if (es !== mine) return; streamOpen = true; retryMs = 1000; emit('conn'); };
    es.onmessage = (ev) => { if (es === mine) handle(ev.data); };
    es.onerror = () => {
      if (es !== mine) return;
      // EventSource retries on its own, but a 401 (signed out) or a dead server
      // closes it for good — back off and try again ourselves.
      streamOpen = false; emit('conn');
      if (es.readyState === EventSource.CLOSED) {
        setTimeout(() => { if (where === 'pc' && es === mine) connect(); }, retryMs);
        retryMs = Math.min(retryMs * 2, 15000);
      }
    };
  }

  function connectLocal() {
    if (es) { es.close(); es = null; }
    streamOpen = true;
    if (!frame) {
      state = null; revision = null; hostConnected = false;
      frame = document.createElement('iframe');
      frame.id = 'tvHost';
      frame.title = 'BHS Studio, running on this TV';
      frame.hidden = true;                              // never drawn: the TV screens are the controls
      frame.tabIndex = -1;
      frame.setAttribute('aria-hidden', 'true');
      frame.setAttribute('allow', 'autoplay');
      frame.src = 'studio.html?tvhost=1';
      document.body.appendChild(frame);
    }
    emit('conn'); emit('state');
  }

  /** 'tv' = run the Studio (and the sound) on this TV · 'pc' = control the Studio on the PC. */
  function setWhere(w) {
    w = w === 'tv' ? 'tv' : 'pc';
    const running = w === 'tv' ? !!frame : !!es;
    if (w === where && running) return;
    where = w;
    if (inFlight) settle({ requestId: inFlight.id, ok: false, error: { code: 'MOVED', message: 'Switched where the Studio runs.' } });
    state = null; revision = null; hostConnected = false; streamOpen = false;
    if (w === 'tv') connectLocal();
    else { if (frame) { frame.remove(); frame = null; } connect(); }
    emit('conn'); emit('state');
  }

  /** The Studio running on this TV hands its messages over here. */
  function fromHost(json) { if (where === 'tv' && frame) handle(json); }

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
    if (!hostConnected) {
      return Promise.resolve({ ok: false, error: { code: 'HOST_OFFLINE', message: where === 'tv'
        ? 'The Studio on this TV is still starting.' : 'Open BHS Studio on the PC and press TV.' } });
    }
    const id = clientId + '-' + (++seq);
    const msg = { v: V, type: 'command', requestId: id, command, payload: payload || {} };
    if (opts && opts.edit) msg.expectedRevision = revision;
    return new Promise((resolve) => {
      inFlight = { id, resolve, timer: setTimeout(() => settle({ requestId: id, ok: false, error: { code: 'TIMEOUT', message: 'The Studio did not answer.' } }), (opts && opts.timeout) || 6000) };
      if (where === 'tv') {
        const body = JSON.stringify(msg);
        const f = frame;
        setTimeout(() => {
          try { f.contentWindow.TvLink.fromTv(body); }
          catch (_) { settle({ requestId: id, ok: false, error: { code: 'HOST_OFFLINE', message: 'The Studio on this TV is still starting.' } }); }
        }, 0);
        return;
      }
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

  /** How well the sound keeps up, when the Studio runs on this TV. */
  function health() {
    try { return where === 'tv' && frame && frame.contentWindow.TvLink ? frame.contentWindow.TvLink.health() : null; }
    catch (_) { return null; }
  }

  return {
    connect, on, send, setWhere, fromHost, health,
    where: () => where,
    state: () => state, revision: () => revision,
    status: () => (!streamOpen ? 'offline'
      : hostConnected ? (state ? 'connected' : 'waiting')
      : where === 'tv' ? 'starting' : 'host-offline'),
    busy: () => !!inFlight
  };
})();
// A top-level const is not a property of window: say it out loud so the Studio running in
// this page's frame (sound on this TV) can hand its messages over (window.parent.TvClient).
window.TvClient = TvClient;
