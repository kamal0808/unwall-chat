// While the assistant is audible, the mic sends silence, so it never hears itself on a loudspeaker.
// It learns how loud its own voice comes back; speech clearly louder than that still gets through (talking over it).
// shortcut: goes by loudness alone, so a speaker right beside the mic can't be talked over; needs real echo cancelling then.
export function createEchoGate({ tailMs = 500, learnMs = 400, over = 2.5, holdMs = 200, quietMs = 600, preRollMs = 400, floor = 0.01 } = {}) {
  let pending = [], pendingLength = 0
  let lastSpeaking = -Infinity, echo = 0, learned = 0, loud = 0, quiet = 0, open = false, held = []

  function block(samples, sampleRate, speaking, now) {
    const ms = samples.length / sampleRate * 1000
    if (speaking) lastSpeaking = now
    if (now - lastSpeaking > tailMs) {
      open = false; loud = 0; held = []
      return [samples]
    }
    let power = 0
    for (const x of samples) power += x * x
    const level = Math.sqrt(power / samples.length)
    const over1 = learned >= learnMs && level > Math.max(floor, echo * over)
    if (open) {
      quiet = over1 ? 0 : quiet + ms
      if (quiet < quietMs) return [samples]
      open = false; loud = 0
    }
    loud = over1 ? loud + ms : Math.max(0, loud - ms / 2)
    if (!over1) {
      if (speaking) learned += ms
      echo = Math.max(level, echo * 0.998)
    }
    held.push(samples)
    while (held.length * ms > preRollMs) held.shift()
    if (loud >= holdMs) {
      open = true; quiet = 0
      const out = held; held = []
      return out
    }
    return [new Float32Array(samples.length)]
  }

  return {
    process(samples, sampleRate, speaking, now = performance.now()) {
      pending.push(Float32Array.from(samples)); pendingLength += samples.length
      if (pendingLength < sampleRate * 0.02) return new Float32Array(0)
      const joined = join(pending, pendingLength)
      pending = []; pendingLength = 0
      const out = block(joined, sampleRate, speaking, now)
      return join(out, out.reduce((n, part) => n + part.length, 0))
    },
  }
}

function join(parts, length) {
  const all = new Float32Array(length)
  let at = 0
  for (const part of parts) { all.set(part, at); at += part.length }
  return all
}
