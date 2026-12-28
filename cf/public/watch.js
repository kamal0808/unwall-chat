// Coach's eyes: MediaPipe finds his joints in the camera picture inside this page and counts reps.
// No picture leaves the device and no AI tokens are used; Coach only gets a line of text with the count.
const LIB = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0', MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
const ARMS = [[11, 13, 15], [12, 14, 16]], SEEN = .5;
const angle = (a, b, c) => { const u = [a.x - b.x, a.y - b.y, a.z - b.z], v = [c.x - b.x, c.y - b.y, c.z - b.z];
  return Math.acos(Math.min(1, Math.max(-1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (Math.hypot(...u) * Math.hypot(...v) || 1)))) * 180 / Math.PI };
const mean = l => l.reduce((a, b) => a + b, 0) / l.length;
const arms = (p, f) => { const l = ARMS.filter(a => a.every(i => p.at[i].visibility > SEEN)).map(f); return l.length ? mean(l) : null };
const elbow = (p, [s, e, w]) => angle(p.world[s], p.world[e], p.world[w]);
const height = (p, [s, , w]) => (p.at[s].y - p.at[w].y) / p.wide; // wrist above shoulder, in shoulder widths
const drop = (p, m) => { if (p.at[11].visibility < SEEN || p.at[12].visibility < SEEN) return null;
  const y = (p.at[11].y + p.at[12].y) / 2; m.top = Math.min(y, m.top === undefined ? y : m.top + .0005); return (y - m.top) / p.wide };
// one number per move: a rep is going under `low`, then over `high`
const MOVES = {
  'Shoulder press': {low: 115, high: 140, of: p => arms(p, a => height(p, a) > 0 ? elbow(p, a) : 0)},
  'Curl': {low: -.45, high: 0, of: p => arms(p, ([, e, w]) => (p.at[e].y - p.at[w].y) / p.wide)}, // hand above elbow; the elbow's angle reads badly when the forearm points at the camera
  'Row': {low: 40, high: 65, of: p => arms(p, a => 180 - elbow(p, a))},
  'Squat': {low: .25, high: .6, of: drop},
  'Squat, no weights': {low: .25, high: .6, of: drop},
  'Side raise': {low: -1, high: -.4, of: p => arms(p, a => height(p, a))},
  'Arm circles': {low: -.08, high: .08, of: (p, m) => { const h = arms(p, a => height(p, a)); if (h === null) return null; m.mid = m.mid === undefined ? h : m.mid * .95 + h * .05; return h - m.mid }},
};
export function counter(name) {
  const move = MOVES[name], mem = {}; let armed = false, smooth = null, last = -1e9, n = 0;
  return {name, get n() { return n }, see(p, t) { // true: a new rep, false: watching, null: can't see him
    const v = move.of(p, mem); if (v === null) return null;
    smooth = smooth === null ? v : smooth * .4 + v * .6;
    if (smooth < move.low) armed = true;
    if (!armed || smooth < move.high || t - last < 500) return false;
    armed = false; last = t; n++; return true } };
}
// at: joints in the picture, x scaled so both axes measure the same; world: joints in metres
export const pose = (r, aspect) => { const at = r.landmarks?.[0]; if (!at) return null; const l = at.map(q => ({...q, x: q.x * aspect}));
  return {at: l, world: r.worldLandmarks[0], wide: Math.max(.05, Math.hypot(l[11].x - l[12].x, l[11].y - l[12].y))} };

let files; // loaded once, on the first Start; each camera gets its own tracker
const finder = async () => { const {FilesetResolver, PoseLandmarker} = await import(LIB + '/vision_bundle.mjs'); files ||= FilesetResolver.forVisionTasks(LIB + '/wasm');
  const made = async delegate => PoseLandmarker.createFromOptions(await files, {baseOptions: {modelAssetPath: MODEL, delegate}, runningMode: 'VIDEO', numPoses: 1});
  return made('GPU').catch(() => made('CPU')) };
// every camera on this device except Iriun, which is his phone: that one stays where it is
async function cameras() {
  const get = v => navigator.mediaDevices.getUserMedia({video: {width: 640, height: 480, ...v}});
  const first = await get({facingMode: 'user'}), used = first.getVideoTracks()[0], phone = d => /iriun/i.test(d.label);
  if (/Android|iPhone|iPad/.test(navigator.userAgent)) return [first]; // a tablet can run only one at a time
  const rest = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput' && !phone(d) && d.label !== used.label);
  const more = (await Promise.allSettled(rest.map(d => get({deviceId: {exact: d.deviceId}})))).filter(r => r.value).map(r => r.value);
  if (!phone(used) || !more.length) return [first, ...more];
  first.getTracks().forEach(t => t.stop()); return more;
}
const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28]];
async function eye(stream, box, changed) {
  const video = Object.assign(document.createElement('video'), {muted: true, playsInline: true, srcObject: stream}), pic = document.createElement('canvas'), g = pic.getContext('2d');
  pic.title = stream.getVideoTracks()[0].label; box.append(pic);
  const me = {run: true, count: null, seenAt: performance.now(), stop() { me.run = false; stream.getTracks().forEach(t => t.stop()); pic.remove(); find?.close() }};
  let find; await video.play(); find = await finder(); if (!me.run) { find.close(); return me }
  let at = -1; me.seenAt = performance.now();
  const tick = () => { if (!me.run) return; const t = performance.now();
    if (video.currentTime !== at && video.videoWidth) { at = video.currentTime; const w = pic.width = 320, h = pic.height = Math.round(320 * video.videoHeight / video.videoWidth);
      g.setTransform(-1, 0, 0, 1, w, 0); g.drawImage(video, 0, 0, w, h);
      const r = find.detectForVideo(video, t), p = pose(r, video.videoWidth / video.videoHeight);
      if (p) { g.strokeStyle = '#b9d86a'; g.lineWidth = 4; for (const [a, b] of BONES) { const [q, s] = [r.landmarks[0][a], r.landmarks[0][b]]; if (q.visibility < SEEN || s.visibility < SEEN) continue; g.beginPath(); g.moveTo(q.x * w, q.y * h); g.lineTo(s.x * w, s.y * h); g.stroke() } }
      const got = p && me.count ? me.count.see(p, t) : p ? false : null; if (got !== null) me.seenAt = t; if (got) changed() }
    setTimeout(tick, 60) };
  tick(); return me;
}
// All cameras watch the same set and the best count wins: a camera at a bad angle misses reps, it rarely invents them.
// box: where he sees himself. on.count(n), on.lost(bool), on.off(why), on.pad(bool)
export function watch(box, on, {pad: isPad} = {}) {
  let run = true, eyes = [], move = null, best = 0, lost = null, pad = null, since = performance.now();
  const total = () => { const n = Math.max(0, pad?.id === move?.id && pad?.n || 0, ...eyes.map(e => e.count?.n || 0)); if (n > best) { best = n; on.count?.(n) } };
  const sees = () => eyes.some(e => performance.now() - e.seenAt < 1500);
  const set = (name, id = Date.now()) => { move = {name, id}; best = 0; since = performance.now(); eyes.forEach(e => { e.count = counter(name); e.seenAt = since }) };
  const check = setInterval(() => { const gone = !sees() && !pad?.sees && performance.now() - since > 3000; if (eyes.length && gone !== lost) on.lost?.(lost = gone) }, 500);
  // the Pad runs this same code on its own page; the two meet at /api/one/eyes, numbers only
  const meet = async () => { if (!run) return;
    try { const r = await (await fetch('/api/one/eyes', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(isPad ? {pad: {id: move?.id || 0, n: best, sees: sees()}} : {move: move?.name || '', id: move?.id || 0})})).json();
      if (isPad) { if (r.coach && r.id && r.id !== move?.id) set(r.move, r.id) } else { if (!!pad !== !!r.pad) on.pad?.(!!r.pad); pad = r.pad || null; total() } } catch {}
    setTimeout(meet, 1000) };
  const stop = () => { run = false; clearInterval(check); eyes.forEach(e => e.stop()); eyes = [] };
  meet();
  (async () => { const all = await cameras(); if (!run) return all.forEach(s => s.getTracks().forEach(t => t.stop()));
    const up = await Promise.allSettled(all.map(async s => { const e = await eye(s, box, total); if (!run) return e.stop(); if (move) e.count = counter(move.name); eyes.push(e) }));
    if (run && !eyes.length) throw up[0].reason;
  })().catch(e => { console.error('camera', e); eyes = []; on.off?.(e.name === 'NotAllowedError' ? 'Camera not allowed, so I can\'t count.' : 'Camera didn\'t start, so I can\'t count.') });
  return {stop, move: set, get count() { return move && {name: move.name, n: best} }};
}
