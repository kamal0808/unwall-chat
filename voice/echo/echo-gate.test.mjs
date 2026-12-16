import assert from 'node:assert/strict'
import { createEchoGate } from './echo-gate.js'
const RATE = 48000, N = 960
let now = 0
const gate = createEchoGate()
const run = (ms, level, speaking) => { let sent = 0
  for (let t = 0; t < ms; t += 20) { now += 20
    const out = gate.process(Float32Array.from({ length: N }, (_, i) => level * Math.SQRT2 * Math.sin(i / 8) * (0.7 + 0.3 * Math.sin(t / 60))), RATE, speaking, now)
    if (out.some(Boolean)) sent += out.length / RATE * 1000 }
  return sent }
assert.equal(run(1000, 0.1, false), 1000, 'he is heard when it is quiet')
now += 2000
assert.equal(run(4000, 0.05, true), 0, 'its own voice is never sent')
assert.equal(run(400, 0.05, false), 0, 'nor the late echo of a Bluetooth speaker')
run(1000, 0.001, false)
assert.equal(run(1000, 0.05, true), 0, 'next reply, still not sent')
assert.ok(run(1000, 0.3, true) >= 800, 'talking over it gets through, first words included')
run(1500, 0.05, true)
assert.equal(run(1000, 0.05, true), 0, 'closes again after he stops')
console.log('echo gate ok')
