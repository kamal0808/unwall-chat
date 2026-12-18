import fs from 'fs'; import { create } from '@ai-ecoverse/wasm-webrtc-audio-processing/node'
const rd = f => { const b = fs.readFileSync(f); let o = 12; while (b.toString('latin1', o, o + 4) !== 'data') o += 8 + b.readUInt32LE(o + 4); const d = b.subarray(o + 8, o + 8 + b.readUInt32LE(o + 4)); return Float32Array.from({length: d.length >> 1}, (_, i) => d.readInt16LE(i * 2) / 32768) }
const v = rd('voice.wav'), h = rd('him.wav'), R = 48000, n = v.length
const rms = (x, a, b) => { let e = 0; a = a * R | 0; b = b * R | 0; for (let i = a; i < b; i++) e += x[i] * x[i]; return Math.sqrt(e / (b - a)) }
for (const [delay, gain, jitter] of [[.1,.3,0],[.25,.3,0],[.25,1,0],[.4,.6,0],[.6,.6,0],[.25,.6,40]]) {
  // small speaker: soft clipping, room reflections, and (last case) Bluetooth whose delay jumps mid-way
  const e = new Float32Array(n), him = new Float32Array(n), at = 12 * R
  for (let i = 0; i < n; i++) { let D = Math.round((delay + (i > n / 2 ? jitter / 1000 : 0)) * R); for (const [d, g] of [[0,1],[.013,.4],[.031,.25],[.07,.12]]) { const k = i - D - (d * R | 0); if (k >= 0) e[i] += Math.tanh(v[k] * gain * 2) / 2 * g } }
  for (let i = 0; i < h.length && at + i < n; i++) him[at + i] = h[i] * .5
  const mic = e.map((x, i) => x + him[i] + (Math.random() - .5) * .001), aec = create({ sampleRate: R, noiseSuppression: true }), out = new Float32Array(n)
  for (let i = 0; i + 128 <= n; i += 128) out.set(aec.cancel(mic.subarray(i, i + 128), v.subarray(i, i + 128)), i)
  const s = aec.stats(), T = h.length / R
  console.log(`late ${delay * 1000}ms x${gain}${jitter ? ' jumps' : ''}: echo ${rms(mic, 4, 11).toFixed(3)} -> start ${rms(out, 0, 2).toFixed(4)}, later ${rms(out, 4, 11).toFixed(4)}; him alone ${rms(him, 12, 12 + T).toFixed(3)}, him after cleaning ${rms(out, 12, 12 + T).toFixed(3)}; after ${rms(out, 18, 24).toFixed(4)} delay=${s.delayMs}`)
}
