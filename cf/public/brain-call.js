// A call where Claude is the brain: the page hears Kamal (Whisper), sends each turn to the Claude session on the Air as his
// own message, speaks Claude's reply (Cloudflare's free voice) and pops up its ui blocks around the mascot. No Gemini.
// Uses canvas.html's globals (queue, deskById, threads, projOf, say, mood, esc, $, deskAt) and vis.js (showVisual, showChat).
(() => {
  const WORKLET = `class Down16k extends AudioWorkletProcessor {
    constructor() { super(); this.ratio = sampleRate / 16000; this.acc = 0; this.sum = 0; this.n = 0; this.out = []; }
    process(inputs) { const ch = inputs[0][0]; if (!ch) return true;
      for (let i = 0; i < ch.length; i++) { this.sum += ch[i]; this.n++; this.acc++;
        if (this.acc >= this.ratio) { this.out.push(this.sum / this.n); this.sum = 0; this.n = 0; this.acc -= this.ratio } }
      if (this.out.length >= 320) this.port.postMessage(Float32Array.from(this.out.splice(0, 320)));
      return true } }
  registerProcessor('down16k', Down16k);`;
  let on = false, ctx, mic, node, cursor = 0, polling = null, playing = [], playhead = 0;
  let speech = [], speaking = false, silentMs = 0, noise = 0.004, heardMs = 0, loudMs = 0;
  window.callOn = () => on;
  window.callTalking = () => on && talking();
  window.callHush = () => { stopPlayback(); window.speechSynthesis?.cancel(); mood('listening') };

  // ---------- hearing: a simple voice detector cuts his speech into turns, Whisper writes them down ----------
  // half-duplex: while it talks (and a moment after) the mic is ignored, so its own voice from the speakers is never heard as him; tap the face to cut it off
  const talking = () => playing.length > 0 || (ctx && playhead > ctx.currentTime - 0.7) || window.speechSynthesis?.speaking;
  function frame(f) {
    if (talking()) { speaking = false; speech = []; silentMs = 0; return }
    let e = 0; for (const x of f) e += x * x; const rms = Math.sqrt(e / f.length);
    if (!speaking) noise = noise * .98 + rms * .02;
    const loud = rms > Math.max(0.015, noise * 3);
    if (loud && !speaking) { speaking = true; speech = []; heardMs = 0; loudMs = 0 }
    if (speaking) { speech.push(f); heardMs += 20; if (loud) { loudMs += 20; silentMs = 0 } else silentMs += 20;
      if (silentMs > 900) { speaking = false; if (loudMs >= 400) turn(speech); speech = [] } }
  }
  // Whisper invents words from noise ("Bye bye", "Outro", "Thank you", other scripts); drop those instead of sending them to Claude
  function noiseText(t) {
    const w = t.toLowerCase().match(/[\p{L}']+/gu) || [];
    if (!w.length || /[\u0400-\u04FF\u0600-\u06FF\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/.test(t)) return true;
    if (w.length >= 2 && new Set(w).size / w.length <= 0.5) return true;
    return /^(thank you|thanks|thanks for watching|you|bye|bye bye|outro|music|okay bye|subscribe|\.+)$/i.test(w.join(' '));
  }
  function wav(frames) {
    const n = frames.reduce((a, f) => a + f.length, 0), buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
    let o = 44; for (const f of frames) for (const x of f) { v.setInt16(o, Math.max(-1, Math.min(1, x)) * 32767, true); o += 2 }
    return new Blob([buf], {type: 'audio/wav'});
  }
  async function turn(frames) {
    // his Phusphus dictionary first, so Whisper hears his proper nouns; then its known mishearings get fixed
    const dict = window.chatNote?.('dictionary') || {};
    const hint = encodeURIComponent([...(dict.boost || []), ...(dict.words || [])].join(', ').slice(0, 580));
    const r = await (await fetch('/api/one/hear?hint=' + hint, {method: 'POST', body: wav(frames)})).json().catch(() => ({}));
    let text = (r.text || '').trim();
    for (const [said, meant] of Object.entries(dict.misheard || {})) text = text.replace(new RegExp(`\\b${said.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'), meant);
    if (!text || noiseText(text)) return;
    say(`<span class="hint">You:</span> ${esc(text)}`); mood('thinking');
    post('/api/one/voice-turn', {text});
  }

  // ---------- Claude's side: its reply comes back through the box as voice events ----------
  async function pollVoice() {
    if (!on) return;
    try {
      const r = await (await fetch(`/api/one?after=${cursor}&d=${typeof deskAt !== 'undefined' ? deskAt : 0}`)).json();
      for (const e of r.stream || []) { cursor = Math.max(cursor, e.id); if (e.kind === 'voice') onVoice(e) }
    } catch {}
    polling = setTimeout(pollVoice, 700);
  }
  function onVoice(e) {
    if (e.tool) { mood('thinking'); say(`<span class="hint">Working: ${esc(e.tool)}…</span>`); return }
    if (e.done) { if (!playing.length) mood('listening'); return }
    const text = e.text || '';
    for (const m of text.matchAll(/```ui\s*\n([\s\S]*?)```/g)) {
      let blocks; try { blocks = JSON.parse(m[1]) } catch { continue }
      for (const b of [].concat(blocks)) b.type === 'chat' ? window.showChat?.(b.id) : window.showVisual?.({...b, kind: b.type, src: b.src || b.url});
    }
    const spoken = text.replace(/```[\s\S]*?```/g, '').replace(/[*_`#>|]/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\s+/g, ' ').trim();
    if (spoken && !/^\(?noise\)?\.?$/i.test(spoken)) { say(esc(spoken)); speakText(spoken) }
  }

  // ---------- speaking: Cloudflare's free voice reads Claude's words, a sentence at a time, in order ----------
  let say1 = Promise.resolve();
  function speakText(text) {
    for (const part of text.match(/[^.!?]+[.!?]*/g) || [text]) {
      const t = part.trim(); if (!t) continue;
      const audio = fetch('/api/one/speak', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({text: t})}).then(r => r.ok ? r.arrayBuffer() : null).catch(() => null);
      say1 = say1.then(async () => { const b = await audio; if (!b || !on) return;
        try { play(await ctx.decodeAudioData(b)) } catch {} });
    }
  }
  function play(buf) {
    const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination);
    playhead = Math.max(playhead, ctx.currentTime + 0.05); src.start(playhead); playhead += buf.duration;
    playing.push(src); mood('talking');
    src.onended = () => { playing = playing.filter(x => x !== src); if (!playing.length && on) mood('listening') };
  }
  function stopPlayback() { playing.forEach(s => { try { s.stop() } catch {} }); playing = []; playhead = 0 }

  // ---------- the call ----------
  let extra = {};
  function brief() {
    const lines = queue().filter(x => x.kind !== 'claude').slice(0, 30).map(x => { const c = x.kind === 'desk' ? deskById(x.desk) : null, t = c ? null : threads[x.thread], id = c ? c.id : t?.id, n = window.chatNote?.(id) || {};
      return `- [${id}] ${projOf(x) || 'other'} · "${c ? c.title : t?.name}": ${n.stands || (c ? c.summary : x.text) || ''}${n.open?.length ? ' | open: ' + n.open.join(' / ') : (c?.needs ? ' | open: ' + c.needs : '')}${c?.cli ? ` (cliSessionId ${c.cli}, folder ${c.folder})` : ''}` });
    const now = new Date().toLocaleString('en-IN', {timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hour12: true});
    return `(Kamal just opened a call on the Unwall canvas. It is ${now} in India.\nHis goals: ${extra.goals || '(none)'}\nHis project priority: ${(extra.order || []).join(', ')}\nHis calendar:\n${extra.today || '(not loaded)'}\n\nWhat waits on him right now:\n${lines.join('\n')}\n\nThe page already said hi. You lead: in two short sentences say the plan for this call (the 3 most important things), show it as a steps block, then start on the first. Never ask him what's next.)`;
  }
  async function startCall() {
    if (on) return;
    on = true; document.body.classList.add('oncall'); $('me').classList.add('ringing'); say('Calling…');
    const AC = window.AudioContext || window.webkitAudioContext;
    try { ctx = new AC({sampleRate: 24000}) } catch { ctx = new AC() }
    try { mic = await navigator.mediaDevices.getUserMedia({audio: {echoCancellation: true, noiseSuppression: true, autoGainControl: true}}) }
    catch { endCall(); return say('I need the microphone for a call.', 5000) }
    await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], {type: 'application/javascript'})));
    node = new AudioWorkletNode(ctx, 'down16k'); ctx.createMediaStreamSource(mic).connect(node);
    node.port.onmessage = e => on && frame(e.data);
    await window.loadNotes?.();
    const r = await (await fetch(`/api/one?after=999999999&d=0`)).json().catch(() => ({}));
    cursor = (r.stream?.at(-1)?.id) || (typeof last !== 'undefined' ? last : 0);
    cursor = Math.max(cursor, typeof last !== 'undefined' ? last : 0);
    $('me').classList.remove('ringing'); mood('thinking'); say('Waking up Claude…');
    extra = {goals: r.settings?.goals, order: r.jorder?.order, today: await fetch('/api/one/notes').then(r => r.json()).then(r => r.notes?.today?.text).catch(() => '')};
    post('/api/one/voice-turn', {text: brief(), fresh: true}); speakText('Hey Kamal. One sec, pulling up what needs you.');
    pollVoice();
  }
  function endCall() {
    if (!on) return;
    on = false; clearTimeout(polling); stopPlayback(); say1 = Promise.resolve();
    mic?.getTracks().forEach(t => t.stop()); try { ctx?.close() } catch {}
    document.body.classList.remove('oncall'); $('me').classList.remove('ringing'); mood(''); window.hideShow?.();
    post('/api/one/voice-turn', {text: '(Kamal hung up. Keep any background work going; tell him next time.)'});
    say('Bye. Tap me when you want to talk.', 4000);
  }
  window.startCall = startCall; window.endCall = endCall;
  window.tellCall = text => on && post('/api/one/voice-turn', {text});
  window.callPick = id => { window.showChat?.(id); window.tellCall(`(Kamal clicked the chat [${id}] on his screen. Talk about that one now.)`) };
})();
