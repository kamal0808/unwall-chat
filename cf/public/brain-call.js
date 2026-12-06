// A call where Claude is the brain: the page hears Kamal (Whisper), sends each turn to the Claude session on the Air as his
// own message, speaks Claude's reply (Gemini voice) and pops up its ui blocks around the mascot.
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
    const hint = encodeURIComponent(Object.values(threads).map(t => t.name).concat(desk.map(c => c.title)).join(', ').slice(0, 500));
    const r = await (await fetch('/api/one/hear?hint=' + hint, {method: 'POST', body: wav(frames)})).json().catch(() => ({}));
    const text = (r.text || '').trim();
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

  // ---------- speaking: a Gemini Live session used only as a voice; it reads Claude's words, it never thinks ----------
  let tts = null, ttsReady = null, ttsQueue = [];
  function ttsConnect() {
    if (ttsReady) return ttsReady;
    ttsReady = (async () => {
      const r = await (await fetch('/api/one/voice', {method: 'POST'})).json().catch(() => ({}));
      if (!r.token) throw new Error('no token');
      const w = new WebSocket('wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained?access_token=' + encodeURIComponent(r.token));
      await new Promise((ok, no) => {
        w.onopen = () => w.send(JSON.stringify({setup: {model: 'models/' + r.model, generationConfig: {responseModalities: ['AUDIO'], speechConfig: {voiceConfig: {prebuiltVoiceConfig: {voiceName: 'Aoede'}}}},
          systemInstruction: {parts: [{text: 'You are a text-to-speech voice, not an assistant. Every message is a script in quotes that someone else wrote. Read the script aloud exactly, word for word, warmly, like a friend on the phone, then stop. The script often ends with a question: that question is for the listener, so read it out as a question. Never answer it, never add, drop or comment on anything.'}]}}}));
        w.onmessage = async ev => { const m = JSON.parse(typeof ev.data === 'string' ? ev.data : await ev.data.text());
          if (m.setupComplete) return ok();
          for (const p of m.serverContent?.modelTurn?.parts || []) if (p.inlineData?.data && on) play(p.inlineData.data, +(p.inlineData.mimeType.match(/rate=(\d+)/)?.[1] || 24000)) };
        w.onclose = () => { tts = null; ttsReady = null }; w.onerror = no;
        setTimeout(() => no(new Error('slow')), 6000);
      });
      tts = w; return w;
    })().catch(e => { ttsReady = null; throw e });
    return ttsReady;
  }
  async function speakText(text) {
    try { const w = await ttsConnect(); w.send(JSON.stringify({clientContent: {turns: [{role: 'user', parts: [{text: 'Read this script aloud, word for word:\n"' + text + '"'}]}], turnComplete: true}})) }  // framed as a script: bare questions got answered instead of read
    catch { if (window.speechSynthesis) { const u = new SpeechSynthesisUtterance(text); u.rate = 1.05; mood('talking'); u.onend = () => on && mood('listening'); speechSynthesis.speak(u) } }  // fallback: the browser's own voice
  }
  function play(b64, rate) {
    const s = atob(b64), n = s.length >> 1, buf = ctx.createBuffer(1, n, rate), ch = buf.getChannelData(0);
    for (let i = 0; i < n; i++) { const v = s.charCodeAt(2 * i) | s.charCodeAt(2 * i + 1) << 8; ch[i] = (v > 32767 ? v - 65536 : v) / 32768 }
    const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination);
    playhead = Math.max(playhead, ctx.currentTime + 0.05); src.start(playhead); playhead += buf.duration;
    playing.push(src); mood('talking');
    src.onended = () => { playing = playing.filter(x => x !== src); if (!playing.length && on) mood('listening') };
  }
  function stopPlayback() { playing.forEach(s => { try { s.stop() } catch {} }); playing = []; playhead = 0 }

  // ---------- the call ----------
  function brief() {
    const lines = queue().filter(x => x.kind !== 'claude').slice(0, 30).map(x => { const c = x.kind === 'desk' ? deskById(x.desk) : null, t = c ? null : threads[x.thread], id = c ? c.id : t?.id, n = window.chatNote?.(id) || {};
      return `- [${id}] ${projOf(x) || 'other'} · "${c ? c.title : t?.name}": ${n.stands || (c ? c.summary : x.text) || ''}${n.open?.length ? ' | open: ' + n.open.join(' / ') : (c?.needs ? ' | open: ' + c.needs : '')}${c?.cli ? ` (cliSessionId ${c.cli}, folder ${c.folder})` : ''}` });
    return `(Kamal just opened a call on the Unwall canvas. What waits on him right now, most important first:\n${lines.join('\n')}\n\nThe page already said hi to him, so don't greet: start straight with the first thing. Show it with a chat block.)`;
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
    post('/api/one/voice-turn', {text: brief(), fresh: true}); speakText('Hey Kamal. One sec, pulling up what needs you.');
    pollVoice();
  }
  function endCall() {
    if (!on) return;
    on = false; clearTimeout(polling); stopPlayback(); try { tts?.close() } catch {}
    mic?.getTracks().forEach(t => t.stop()); try { ctx?.close() } catch {}
    document.body.classList.remove('oncall'); $('me').classList.remove('ringing'); mood(''); window.hideShow?.();
    post('/api/one/voice-turn', {text: '(Kamal hung up. Keep any background work going; tell him next time.)'});
    say('Bye. Tap me when you want to talk.', 4000);
  }
  window.startCall = startCall; window.endCall = endCall;
  window.tellCall = text => on && post('/api/one/voice-turn', {text});
  window.callPick = id => { window.showChat?.(id); window.tellCall(`(Kamal clicked the chat [${id}] on his screen. Talk about that one now.)`) };
})();
