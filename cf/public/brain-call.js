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
  let on = false, ctx, mic, node, cursor = 0, playing = [], playhead = 0, ws = null, hushed = false;
  let speech = [], speaking = false, silentMs = 0, noise = 0.004, heardMs = 0, loudMs = 0;
  window.callOn = () => on;
  window.callTalking = () => on && talking();
  window.callHush = () => { stopPlayback(); hushed = true; mood('listening') };

  // ---------- hearing: Deepgram Flux streams his words and says when his turn is over (no silence timer) ----------
  // falls back to the old way (a loudness detector + Whisper) if the live socket can't open
  const talking = () => playing.length > 0 || (ctx && playhead > ctx.currentTime - 0.3);
  let said = [];  // what it said lately, so its own voice leaking into the mic is never taken as his
  const echo = t => { const w = t.toLowerCase().match(/[a-z']+/g) || [], mine = new Set(said.join(' ').toLowerCase().match(/[a-z']+/g) || []);
    return w.length > 0 && w.filter(x => mine.has(x)).length / w.length > 0.6 };
  async function listen() {
    try {
      const {t} = await (await fetch('/api/one/listen-ticket')).json();
      const s = new WebSocket(location.origin.replace(/^http/, 'ws') + '/api/one/listen?t=' + t);
      s.binaryType = 'arraybuffer';
      await new Promise((ok, no) => { s.onopen = ok; s.onerror = no; setTimeout(no, 5000) });
      ws = s; let acked = -1;
      s.onmessage = e => { let m; try { m = JSON.parse(e.data) } catch { return }
        const text = (m.transcript || '').trim();
        if (m.event === 'Update' && talking() && text.split(/\s+/).length >= 3 && !echo(text)) bargeIn();
        if (m.event === 'EagerEndOfTurn' && text && !echo(text) && acked !== m.turn_index) { acked = m.turn_index; filler('ack') }
        if (m.event === 'EndOfTurn' && text && !echo(text)) heard(text, acked === m.turn_index); };
      s.onclose = () => { if (ws === s) { ws = null; if (on) setTimeout(listen, 300) } };
    } catch { ws = null; browserEars() }
  }
  // no live hearing (the backup box on the mini has no Cloudflare speech): the browser's own speech recognition hears him
  let rec = null;
  function browserEars() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR || rec) return;
    rec = new SR(); rec.continuous = true; rec.interimResults = true; rec.lang = 'en-IN';
    rec.onresult = e => { for (let i = e.resultIndex; i < e.results.length; i++) { const r = e.results[i], text = r[0].transcript.trim();
      if (!text || echo(text)) continue;
      if (!r.isFinal) { if (talking() && text.split(/\s+/).length >= 3) bargeIn(); continue }
      heard(text, false) } };
    rec.onend = () => { if (on && rec) try { rec.start() } catch {} };
    try { rec.start() } catch {}
    window.browserEarsOn = true;
  }
  // he started talking over it: stop at once, and drop the rest of that reply
  function bargeIn() { if (!talking()) return; stopPlayback(); hushed = true; mood('listening') }
  function frame(f) {
    if (rec) return;  // the browser is listening itself
    if (ws?.readyState === 1) { const b = new Int16Array(f.length); for (let i = 0; i < f.length; i++) b[i] = Math.max(-1, Math.min(1, f[i])) * 32767; ws.send(b.buffer); return }
    if (talking()) { speaking = false; speech = []; silentMs = 0; return }
    let e = 0; for (const x of f) e += x * x; const rms = Math.sqrt(e / f.length);
    if (!speaking) noise = noise * .98 + rms * .02;
    const loud = rms > Math.max(0.015, noise * 3);
    if (loud && !speaking) { speaking = true; speech = []; heardMs = 0; loudMs = 0 }
    if (speaking) { speech.push(f); heardMs += 20; if (loud) { loudMs += 20; silentMs = 0 } else silentMs += 20;
      if (silentMs > 700) { speaking = false; if (loudMs >= 400) { filler('ack'); whisper(speech) } speech = [] } }
  }
  // Whisper invents words from noise ("Bye bye", "Outro", "Thank you", other scripts); drop those instead of sending them to Claude
  function noiseText(t) {
    const w = t.toLowerCase().match(/[\p{L}']+/gu) || [];
    if (!w.length || /[Ѐ-ӿ؀-ۿ぀-ヿ一-鿿가-힯]/.test(t)) return true;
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
  const dict = () => window.chatNote?.('dictionary') || {};
  async function whisper(frames) {
    const d = dict(), hint = encodeURIComponent([...(d.boost || []), ...(d.words || [])].join(', ').slice(0, 580));
    const r = await (await fetch('/api/one/hear?hint=' + hint, {method: 'POST', body: wav(frames)})).json().catch(() => ({}));
    heard((r.text || '').trim(), true);
  }
  let bridge = null;
  function heard(text, acked) {
    for (const [s, meant] of Object.entries(dict().misheard || {})) text = text.replace(new RegExp(`\\b${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'), meant);
    if (!text || noiseText(text)) return;
    hushed = false;
    say(`<span class="hint">You:</span> ${esc(text)}`); mood('thinking');
    if (!acked) filler('ack');
    // still nothing to say after a beat: a person fills it ("one sec") instead of going silent
    clearTimeout(bridge); bridge = setTimeout(() => { if (!talking()) filler('bridge') }, 2200);
    post('/api/one/voice-turn', {text});
  }

  // ---------- fillers: short sounds made once per call, played the instant his turn ends ----------
  const FILL = {hi: ['Hey Kamal.', 'Hey.'], ack: ['Mm-hm.', 'Okay.', 'Right.', 'Got it.', 'Mm.'], bridge: ['One sec.', 'Let me see.', 'Hmm, let me check.', 'Pulling that up.']};
  let fills = {hi: [], ack: [], bridge: []}, lastFill = '';
  async function loadFills(kinds) {
    await Promise.all(kinds.map(async k => { fills[k] = (await Promise.all(FILL[k].map(async t => { const b = await pcmClip(t); return b && {t, b} }))).filter(Boolean) }));
  }
  function filler(kind) {
    if (!on || talking()) return;
    const opts = fills[kind].filter(x => x.t !== lastFill); if (!opts.length) return;
    const f = opts[Math.floor(Math.random() * opts.length)]; lastFill = f.t; play(f.b);
  }

  // ---------- Claude's side: its reply arrives on a held-open feed the moment each sentence is written ----------
  async function pollVoice() {
    while (on) {
      try {
        const r = await (await fetch(`/api/one/voice-wait?after=${cursor}`)).json();
        for (const e of r.stream || []) { cursor = Math.max(cursor, e.id); onVoice(e) }
      } catch { await new Promise(r => setTimeout(r, 500)) }
    }
  }
  function onVoice(e) {
    if (e.tool) { mood('thinking'); say(`<span class="hint">Working: ${esc(e.tool)}…</span>`); if (!talking()) filler('bridge'); return }
    if (e.done) { hushed = false; if (!playing.length) mood('listening'); return }
    if (hushed) return;
    const text = e.text || '';
    for (const m of text.matchAll(/```ui\s*\n([\s\S]*?)```/g)) {
      let blocks; try { blocks = JSON.parse(m[1]) } catch { continue }
      for (const b of [].concat(blocks)) b.type === 'chat' ? window.showChat?.(b.id) : b.type === 'queue' ? window.showQueue?.(b) : window.showVisual?.({...b, kind: b.type, src: b.src || b.url});
    }
    const spoken = text.replace(/```[\s\S]*?```/g, '').replace(/[*_`#>|]/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\s+/g, ' ').trim();
    if (spoken && !/^\(?(noise|ok)\)?\.?$/i.test(spoken)) { clearTimeout(bridge); say(esc(spoken)); speakText(spoken) }
  }

  // ---------- speaking: Cloudflare's voice streams raw audio; each sentence starts playing on its first bytes, in order ----------
  function pcmStream(text, onChunk) {
    return fetch('/api/one/speak', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({text, pcm: true})}).then(async r => {
      if (!r.ok || !r.body) return;
      const rd = r.body.getReader(); let left = null;
      for (;;) { const {done, value} = await rd.read(); if (done) break;
        let u = value; if (left) { u = new Uint8Array(left.length + value.length); u.set(left); u.set(value, left.length); left = null }
        if (u.length % 2) { left = u.slice(-1); u = u.subarray(0, u.length - 1) }
        if (!u.length) continue;
        const i16 = new Int16Array(u.buffer.slice(u.byteOffset, u.byteOffset + u.length)), f = new Float32Array(i16.length);
        for (let i = 0; i < i16.length; i++) f[i] = i16[i] / 32768;
        onChunk(f) }
    }).catch(() => {});
  }
  // fillers are kept in the browser after the first call, so "Hey Kamal" and "mm" play at once even when Cloudflare is slow
  async function pcmClip(text) {
    const key = 'fill:' + text; let parts = [];
    try { const c = localStorage.getItem(key); if (c) { const b = Uint8Array.from(atob(c), x => x.charCodeAt(0)); parts = [new Float32Array(new Int16Array(b.buffer)).map(x => x / 32768)] } } catch {}
    if (!parts.length) {
      await pcmStream(text, f => parts.push(f));
      try { const all = new Int16Array(parts.reduce((a, p) => a + p.length, 0)); let o = 0; for (const p of parts) for (const x of p) all[o++] = x * 32768;
        let bin = ''; const u = new Uint8Array(all.buffer); for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode(...u.subarray(i, i + 0x8000));
        if (all.length) localStorage.setItem(key, btoa(bin)) } catch {}
    }
    const n = parts.reduce((a, p) => a + p.length, 0); if (!n || !ctx) return null;
    const b = ctx.createBuffer(1, n, 24000), d = b.getChannelData(0); let o = 0; for (const p of parts) { d.set(p, o); o += p.length } return b;
  }
  let say1 = Promise.resolve();
  function speakText(text) {
    said = said.concat(text).slice(-6);
    for (const part of text.match(/[^.!?]+[.!?]*/g) || [text]) {
      const t = part.trim(); if (!t) continue;
      // fetch now, play in turn: chunks wait in a list until the sentence before has been scheduled
      const q = {chunks: [], done: false, wake: null};
      pcmStream(t, f => { q.chunks.push(f); q.wake?.() }).then(() => { q.done = true; q.wake?.() });
      say1 = say1.then(async () => {
        for (;;) {
          // pieces arrive a few ms long; join them into 0.1 s or longer, or the joins click
          const n = q.chunks.reduce((a, f) => a + f.length, 0);
          if (n && (n >= 2400 || q.done)) { const b = ctx.createBuffer(1, n, 24000), d = b.getChannelData(0); let o = 0;
            for (const f of q.chunks.splice(0)) { d.set(f, o); o += f.length } if (on && !hushed) play(b) }
          if (q.done && !q.chunks.length) return;
          await new Promise(r => q.wake = r); q.wake = null;
        }
      });
    }
  }
  function play(buf) {
    const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination);
    // starting from silence: a short head start, so audio that streams in at speaking speed never runs dry mid-word
    playhead = playhead > ctx.currentTime ? playhead : ctx.currentTime + 0.15; src.start(playhead); playhead += buf.duration;
    playing.push(src); mood('talking');
    src.onended = () => { playing = playing.filter(x => x !== src); if (!playing.length && on) mood('listening') };
  }
  function stopPlayback() { playing.forEach(s => { try { s.stop() } catch {} }); playing = []; playhead = 0 }

  // ---------- the queue it drives, pinned on screen; tap an item to make it the current one ----------
  window.showQueue = q => {
    let el = document.getElementById('callq');
    if (!el) { el = document.createElement('div'); el.id = 'callq'; document.body.appendChild(el);
      el.style.cssText = 'position:fixed;top:16px;left:16px;z-index:50;max-width:260px;padding:10px 12px;border-radius:14px;background:rgba(20,20,24,.82);color:#fff;font:13px/1.45 Figtree,system-ui,sans-serif;backdrop-filter:blur(8px)' }
    el.innerHTML = '<div style="opacity:.6;font-size:11px;letter-spacing:.08em;margin-bottom:4px">NOW · NEXT</div>' + (q.items || []).map(i =>
      `<div data-id="${esc(i.id || '')}" style="cursor:pointer;padding:2px 0;${i.id === q.now ? 'font-weight:700' : 'opacity:.7'}">${i.id === q.now ? '▶ ' : '· '}${esc(i.label || '')}</div>`).join('');
    el.onclick = e => { const d = e.target.closest('[data-id]'); if (d) window.tellCall(`(Kamal tapped "${d.textContent.replace(/^[▶·]\s*/, '')}" [${d.dataset.id}] in the queue: make it the current item now.)`) };
  };

  // ---------- the call ----------
  let extra = {};
  function brief() {
    const lines = queue().filter(x => x.kind !== 'claude').slice(0, 30).map(x => { const c = x.kind === 'desk' ? deskById(x.desk) : null, t = c ? null : threads[x.thread], id = c ? c.id : t?.id, n = window.chatNote?.(id) || {};
      return `- [${id}] ${projOf(x) || 'other'} · "${c ? c.title : t?.name}": ${n.stands || (c ? c.summary : x.text) || ''}${n.open?.length ? ' | open: ' + n.open.join(' / ') : (c?.needs ? ' | open: ' + c.needs : '')}${c?.cli ? ` (cliSessionId ${c.cli}, folder ${c.folder})` : ''}` });
    const now = new Date().toLocaleString('en-IN', {timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hour12: true});
    return `(Kamal just opened a call on the Unwall canvas. It is ${now} in India.\nHis goals: ${extra.goals || '(none)'}\nHis project priority: ${(extra.order || []).join(', ')}\nHis calendar:\n${extra.today || '(not loaded)'}\n\nWhat waits on him right now:\n${lines.join('\n')}\n\nThe page already said hi. Open with one short line about him (the hour, what he's been in today), not a task. Then build the queue from what waits on him (real work only, his project priority first), show it as a queue block, and start driving the top item in the same reply.)`;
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
    listen(); loadFills(['hi']).then(() => { filler('hi'); loadFills(['ack', 'bridge']) });  // a hello the instant it connects; Claude's first line follows
    await window.loadNotes?.();
    const r = await (await fetch(`/api/one?after=999999999&d=0`)).json().catch(() => ({}));
    cursor = (r.stream?.at(-1)?.id) || (typeof last !== 'undefined' ? last : 0);
    cursor = Math.max(cursor, typeof last !== 'undefined' ? last : 0);
    $('me').classList.remove('ringing'); mood('thinking'); say('Waking up Claude…');
    extra = {goals: r.settings?.goals, order: r.jorder?.order, today: await fetch('/api/one/notes').then(r => r.json()).then(r => r.notes?.today?.text).catch(() => '')};
    post('/api/one/voice-turn', {text: brief(), fresh: true});
    pollVoice();
  }
  function endCall() {
    if (!on) return;
    on = false; clearTimeout(bridge); stopPlayback(); say1 = Promise.resolve(); try { ws?.close() } catch {} ws = null; try { const r = rec; rec = null; r?.stop() } catch {}
    mic?.getTracks().forEach(t => t.stop()); try { ctx?.close() } catch {}
    document.body.classList.remove('oncall'); document.getElementById('callq')?.remove(); $('me').classList.remove('ringing'); mood(''); window.hideShow?.();
    post('/api/one/voice-turn', {text: '(Kamal hung up. Keep any background work going; tell him next time.)'});
    say('Bye. Tap me when you want to talk.', 4000);
  }
  window.startCall = startCall; window.endCall = endCall;
  window.tellCall = text => on && post('/api/one/voice-turn', {text});
  window.callPick = id => { window.showChat?.(id); window.tellCall(`(Kamal clicked the chat [${id}] on his screen. Talk about that one now.)`) };
})();
