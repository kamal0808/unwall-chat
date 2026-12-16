// The call's microphone: removes the voice we are playing (input 1) from what the mic hears (input 0) with WebRTC's echo
// canceller, then sends 16 kHz audio to the page. aec.js and aec.wasm are @ai-ecoverse/wasm-webrtc-audio-processing 2.1.0-2,
// unchanged (licences in aec-licenses.txt).
// The browser's mic timing slips a few ms in the gaps between replies, and the canceller needs about a second of speech to
// catch up, so at the start of each reply only a voice louder than the expected echo goes through. Someone already talking
// when it starts is never held back, nor is anyone after that.
// shortcut: copes with a speaker up to about 400 ms late; delay the reference if one is slower.
import {instantiate} from './aec.js';
const SILENCE = new Float32Array(128), FRAME = 0.02, SETTLE = 2 / FRAME, GAP = 0.4 / FRAME, TAIL = 25;
const level = (sum, n) => Math.sqrt(sum / n);
registerProcessor('call-mic', class extends AudioWorkletProcessor {
  constructor({processorOptions: {module}}) {
    super();
    this.aec = instantiate(module).create({sampleRate, noiseSuppression: true});
    this.clean = new Float32Array(128); this.out = new Float32Array(320); this.n = 0; this.sum = 0; this.k = 0;
    this.micE = this.refE = 0; this.refs = new Float32Array(TAIL); this.i = 0;
    this.active = 0; this.quiet = GAP; this.spoke = GAP; this.gain = 1;  // gain: how loud the echo comes back, learned once settled
  }
  process([[mic], [played]]) {
    if (!mic) return true;
    this.aec.cancel(mic, played || SILENCE, this.clean);
    for (let i = 0; i < 128; i++) {
      this.micE += mic[i] ** 2; if (played) this.refE += played[i] ** 2;
      this.sum += this.clean[i];
      if (++this.k < 3) continue;  // 48 kHz to 16 kHz
      this.out[this.n++] = this.sum / 3; this.sum = 0; this.k = 0;
      if (this.n === 320) { this.port.postMessage(this.held() ? new Float32Array(320) : this.out.slice()); this.n = 0 }
    }
    return true;
  }
  held() {
    const mic = level(this.micE, 960), ref = level(this.refE, 960); this.micE = this.refE = 0;
    let e = 0; for (const x of this.out) e += x * x;
    const clean = level(e, 320);
    this.refs[this.i++ % TAIL] = ref;
    const loud = Math.max(...this.refs);  // the echo is up to half a second late
    if (ref > 0.003) { if (this.quiet >= GAP) this.active = this.spoke < GAP ? SETTLE : 0; this.active++; this.quiet = 0 } else this.quiet++;
    if (loud < 0.003) { this.spoke = clean > 0.015 ? 0 : this.spoke + 1; return false }
    if (this.active > SETTLE && clean < mic * 0.1) { const g = mic / loud; this.gain = g > this.gain ? g : this.gain * 0.995 + g * 0.005 }
    return this.active <= SETTLE && clean < loud * this.gain * 1.3;
  }
});
