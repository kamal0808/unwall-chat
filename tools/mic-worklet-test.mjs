// The call's mic, offline: four replies over a loudspeaker whose lateness slips in the gaps, and a person who talks between them
// over one reply, and as one starts. Usage (Mac, for `say`): node tools/mic-worklet-test.mjs
import fs from 'fs'; import os from 'os'; import {execFileSync} from 'child_process'; import assert from 'assert';
const say = (voice, text) => { const f = `${os.tmpdir()}/mw.wav`; execFileSync('say', ['-v', voice, '-o', f, '--data-format=LEI16@48000', text]); const b = fs.readFileSync(f), o = b.indexOf('data') + 8; return Float32Array.from({length: (b.length - o) >> 1}, (_, i) => b.readInt16LE(o + i * 2) / 32768) };
let Mic; globalThis.sampleRate = 48000; globalThis.registerProcessor = (_, c) => { Mic = c };
globalThis.AudioWorkletProcessor = class { port = {postMessage: f => got.push(f)} }; let got = [];
await import('../cf/public/mic-worklet.js');
const module = new WebAssembly.Module(fs.readFileSync(new URL('../cf/public/aec.wasm', import.meta.url))), R = 48000;
const unwall = say('Samantha', 'Every evening the keeper climbed the long stairs, lit the great lamp, and watched the ships go by. One night the lamp would not light, and a storm was coming in fast from the west. He took his own small lantern and waved it until morning.');
const him = say('Daniel', 'Hold on, hold on. Can I ask you something else before you go on?');
const n = 92 * R, ref = new Float32Array(n), mic = new Float32Array(n), starts = [2, 24, 44, 70], late = [270.6, 269.4, 264, 264], hims = [17, 39, 51, 68.5];
starts.forEach((t, k) => { ref.set(unwall.subarray(0, 13 * R), t * R); const d = Math.round(late[k] * 48); for (let i = 0; i < 13 * R && i < unwall.length; i++) mic[t * R + i + d] += Math.tanh(unwall[i] * 2) / 2 });
for (const t of hims) him.forEach((x, i) => { mic[t * R + i] += x * .6 }); for (let i = 0; i < n; i++) mic[i] += (Math.random() - .5) * 5e-4;
const w = new Mic({processorOptions: {module}}); w.port = {postMessage: f => got.push(f)};
for (let i = 0; i + 128 <= n; i += 128) w.process([[mic.subarray(i, i + 128)], [ref.subarray(i, i + 128)]]);
const part = (a, b) => got.slice(a * 50, b * 50).filter(f => f.some(x => Math.abs(x) > .01)).length;
const loudest = (a, b) => Math.max(...got.slice(a * 50, b * 50).map(f => Math.sqrt(f.reduce((s, x) => s + x * x, 0) / 320)));
const echo = [...starts.slice(0, 3).map(t => loudest(t, t + 6)), loudest(57, 60)], heard = hims.map(t => loudest(t, t + 3));
console.log('its own voice left in the mic, per reply:', echo.map(x => x.toFixed(4)).join(' '), '\nhim, between replies and talking over it:', heard.map(x => x.toFixed(4)).join(' '));
assert(Math.max(...echo) < .02, 'it would hear itself'); assert(part(70.3, 72) > 25, 'cut off when a reply starts on top of him'); assert(Math.min(...heard) > .03, 'he would not be heard'); console.log('ok');
