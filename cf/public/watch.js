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

let finder; // loaded once, on the first Start
const load = () => finder ||= (async () => { const {FilesetResolver, PoseLandmarker} = await import(LIB + '/vision_bundle.mjs'), files = await FilesetResolver.forVisionTasks(LIB + '/wasm');
  const make = delegate => PoseLandmarker.createFromOptions(files, {baseOptions: {modelAssetPath: MODEL, delegate}, runningMode: 'VIDEO', numPoses: 1});
  return make('GPU').catch(() => make('CPU')) })().catch(e => { finder = null; throw e });
// the laptop's own camera first; Iriun is his phone, which stays where it is
async function camera() {
  const get = id => navigator.mediaDevices.getUserMedia({video: {width: 640, height: 480, ...(id ? {deviceId: {exact: id}} : {facingMode: 'user'})}});
  const first = await get(), cams = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
  const own = cams.find(d => /facetime|built-?in|macbook/i.test(d.label)), now = first.getVideoTracks()[0];
  if (!own || now.label === own.label) return first;
  first.getTracks().forEach(t => t.stop()); return get(own.deviceId);
}
const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28]];
// eye: the canvas he sees himself in. on.count(n), on.lost(bool), on.off(why)
export function watch(eye, on) {
  let run = true, stream, count = null, seenAt = 0, lost = false;
  const video = Object.assign(document.createElement('video'), {muted: true, playsInline: true}), g = eye.getContext('2d');
  const stop = () => { run = false; stream?.getTracks().forEach(t => t.stop()) };
  (async () => {
    stream = await camera(); if (!run) return stop();
    video.srcObject = stream; await video.play();
    const find = await load(); let at = -1; seenAt = performance.now();
    const tick = () => { if (!run) return; const t = performance.now();
      if (video.currentTime !== at && video.videoWidth) { at = video.currentTime; const w = eye.width = 320, h = eye.height = Math.round(320 * video.videoHeight / video.videoWidth);
        g.setTransform(-1, 0, 0, 1, w, 0); g.drawImage(video, 0, 0, w, h);
        const r = find.detectForVideo(video, t), p = pose(r, video.videoWidth / video.videoHeight);
        if (p) { g.strokeStyle = '#b9d86a'; g.lineWidth = 4; for (const [a, b] of BONES) { const [q, s] = [r.landmarks[0][a], r.landmarks[0][b]]; if (q.visibility < SEEN || s.visibility < SEEN) continue; g.beginPath(); g.moveTo(q.x * w, q.y * h); g.lineTo(s.x * w, s.y * h); g.stroke() } }
        const got = p && count ? count.see(p, t) : p ? false : null;
        if (got !== null) seenAt = t; if (got) on.count(count.n);
        if (lost !== t - seenAt > 1500) on.lost(lost = !lost) }
      setTimeout(tick, 60) };
    tick();
  })().catch(e => { stop(); on.off(e.name === 'NotAllowedError' ? 'Camera not allowed, so I can\'t count.' : 'Camera didn\'t start, so I can\'t count.') });
  return {stop, move: name => { count = counter(name); seenAt = performance.now() }, get count() { return count }};
}
