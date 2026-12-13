// stretch-worker.js — runs Stretch.samples (engine/stretch.js) on a background thread, so stretching a loop
// to a new tempo never holds up the music (a TV's chip can take a second over it).
importScripts('stretch.js');
onmessage = (e) => {
  const { id, channels, factor, sampleRate } = e.data;
  const out = Stretch.samples(channels, factor, { sampleRate });
  postMessage({ id, out }, out.map(a => a.buffer));
};
