import { instantiate } from '@ai-ecoverse/wasm-webrtc-audio-processing'
import wasmUrl from '@ai-ecoverse/wasm-webrtc-audio-processing/webrtc-audio-processing.wasm?url'

// WebRTC's echo canceller, fed the exact voice we play, so talking over it on a loudspeaker works.
// The browser's own one is off: it kept leaking the voice on a Bluetooth speaker with a separate mic.
// shortcut: copes with a speaker up to about 400 ms late; delay the reference if one is slower.
let compiled
export async function createEchoCanceller(sampleRate) {
  compiled ||= fetch(wasmUrl).then(response => response.arrayBuffer()).then(bytes => WebAssembly.compile(bytes))
  compiled.catch(() => { compiled = undefined })
  return instantiate(await compiled).create({ sampleRate, noiseSuppression: true })
}

const buses = new WeakMap()
export function playedVoice(context) {
  if (!buses.has(context)) buses.set(context, context.createGain())
  return buses.get(context)
}
