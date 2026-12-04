// A live voice call with the mascot (Gemini Live, as Talkie does): it speaks first, goes through what waits on Kamal,
// listens, and sends what he says to the exact chat. Uses canvas.html's globals (queue, threads, desk, send, jump, say, mood).
(() => {
  const WORKLET = `class Down16k extends AudioWorkletProcessor {
    constructor() { super(); this.ratio = sampleRate / 16000; this.acc = 0; this.sum = 0; this.n = 0; this.out = []; }
    process(inputs) { const ch = inputs[0][0]; if (!ch) return true;
      for (let i = 0; i < ch.length; i++) { this.sum += ch[i]; this.n++; this.acc++;
        if (this.acc >= this.ratio) { this.out.push(this.sum / this.n); this.sum = 0; this.n = 0; this.acc -= this.ratio } }
      if (this.out.length >= 320) this.port.postMessage(Float32Array.from(this.out.splice(0, 320)));
      return true } }
  registerProcessor('down16k', Down16k);`;
  const b64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s) };
  const unb64 = str => { const s = atob(str), b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b };

  let ws = null, ctx, mic, node, playhead = 0, sources = [], told = new Set(), heard = '', spoke = '', quietSince = 0, timer;
  const on = () => !!ws;
  window.callOn = on;

  // what waits on him, most important first (the canvas's own Next order), as the model reads it
  function items() {
    const seen = new Set(), out = [];
    for (const x of queue()) {
      if (x.kind === 'claude') continue;
      const c = x.kind === 'desk' ? deskById(x.desk) : null, t = c ? null : threads[x.thread];
      const id = c ? c.id : t?.id;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push({id, project: projOf(x) || 'other', title: c ? c.title : t.name, what: (c ? c.needs || c.summary : x.text || t.ask || t.receipt || '').slice(0, 300), asks: c ? c.state === 'asked' : x.kind === 'ask'});
      if (out.length >= 30) break;
    }
    return out;
  }
  const line = i => `- [${i.id}] ${i.project} · "${i.title}"${i.asks ? ' (asks him)' : ''}: ${i.what}`;

  function instructions(list) {
    return `You are Unwall, the friendly face on Kamal's screen, on a live voice call with him. He runs many projects through Claude chats; below is what waits on him, most important first.
Speak first: one short hello, then the first project. Talk like a friend on the phone: short spoken sentences, one thing at a time, then stop and let him answer. Group a project's chats together. Never read ids, links, file names or lists out loud.
When he says what to do about a chat, call send_to_chat with that chat's id and his instruction written as he would type it (first person, his words). Then say a few words like "Done, sent" and move to the next thing.
If he wants to look at one, call open_chat. If he says he's done or says bye, say bye and call end_call.
Things that need nothing from him: mention them in one line together, or skip them. If you don't know something, say so; never invent.
He may mix Hindi and English; answer the same way.

What waits on him:
${list.map(line).join('\n') || '(nothing right now)'}`;
  }

  const tools = [{functionDeclarations: [
    {name: 'send_to_chat', description: "Send Kamal's instruction to one of his chats.", parameters: {type: 'OBJECT', properties: {id: {type: 'STRING', description: 'the chat id in brackets'}, message: {type: 'STRING', description: 'his instruction, in his words'}}, required: ['id', 'message']}},
    {name: 'open_chat', description: 'Show one chat on his screen.', parameters: {type: 'OBJECT', properties: {id: {type: 'STRING'}}, required: ['id']}},
    {name: 'end_call', description: 'End the call.', parameters: {type: 'OBJECT', properties: {}}},
  ]}];

  function play(bytes, rate) {
    const n = bytes.length >> 1, view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const buf = ctx.createBuffer(1, n, rate), ch = buf.getChannelData(0);
    for (let i = 0; i < n; i++) ch[i] = view.getInt16(i * 2, true) / 32768;
    const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination);
    playhead = Math.max(playhead, ctx.currentTime + 0.05); src.start(playhead); playhead += buf.duration;
    sources.push(src); mood('talking');
    src.onended = () => { sources = sources.filter(x => x !== src); if (!sources.length) { mood(on() ? 'listening' : ''); quietSince = Date.now() } };
  }
  const stopPlayback = () => { sources.forEach(s => { try { s.stop() } catch {} }); sources = []; playhead = 0 };

  function tool(fc) {
    const a = fc.args || {}, known = items().some(i => i.id === a.id) || deskById(a.id) || threads[a.id];
    let response = {ok: true};
    if (fc.name === 'send_to_chat') { if (known && a.message) send(a.message, a.id); else response = {ok: false, error: 'unknown chat id'} }
    else if (fc.name === 'open_chat') { const x = queue().find(x => x.desk === a.id || x.thread === a.id); if (x) jump(x); else response = {ok: false, error: 'not found'} }
    else if (fc.name === 'end_call') setTimeout(() => endCall(), 1500);
    ws?.send(JSON.stringify({toolResponse: {functionResponses: [{id: fc.id, name: fc.name, response}]}}));
  }

  async function startCall() {
    if (ws) return;
    say('Calling…'); $('me').classList.add('ringing');
    const AC = window.AudioContext || window.webkitAudioContext;
    try { ctx = new AC({sampleRate: 24000}) } catch { ctx = new AC() }
    try { mic = await navigator.mediaDevices.getUserMedia({audio: {echoCancellation: true, noiseSuppression: true, autoGainControl: true}}) }
    catch { $('me').classList.remove('ringing'); return say('I need the microphone for a call.', 5000) }
    const r = await (await fetch('/api/one/voice', {method: 'POST'})).json().catch(() => ({}));
    if (!r.token) { mic.getTracks().forEach(t => t.stop()); $('me').classList.remove('ringing'); return say(r.error === 'no voice key yet' ? 'Voice calls need a Gemini key on Unwall first.' : "Couldn't start the call. Try again.", 6000) }
    await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], {type: 'application/javascript'})));
    node = new AudioWorkletNode(ctx, 'down16k'); ctx.createMediaStreamSource(mic).connect(node);
    const list = items(); told = new Set(list.map(i => i.id + '|' + i.what));
    ws = new WebSocket('wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained?access_token=' + encodeURIComponent(r.token));
    ws.onopen = () => ws.send(JSON.stringify({setup: {
      model: 'models/' + r.model,
      generationConfig: {responseModalities: ['AUDIO'], speechConfig: {voiceConfig: {prebuiltVoiceConfig: {voiceName: 'Aoede'}}}},
      systemInstruction: {parts: [{text: instructions(list)}]}, tools,
      inputAudioTranscription: {}, outputAudioTranscription: {},
      realtimeInputConfig: {automaticActivityDetection: {endOfSpeechSensitivity: 'END_SENSITIVITY_LOW', silenceDurationMs: 700}},
    }}));
    ws.onmessage = async ev => {
      const m = JSON.parse(typeof ev.data === 'string' ? ev.data : await ev.data.text());
      if (m.setupComplete) {
        $('me').classList.remove('ringing'); document.body.classList.add('oncall'); say('');
        node.port.onmessage = e => { if (ws?.readyState !== 1) return; const f = e.data, pcm = new Uint8Array(f.length * 2), v = new DataView(pcm.buffer);
          for (let i = 0; i < f.length; i++) v.setInt16(i * 2, Math.max(-1, Math.min(1, f[i])) * 32767 | 0, true);
          ws.send(JSON.stringify({realtimeInput: {audio: {mimeType: 'audio/pcm;rate=16000', data: b64(pcm)}}})) };
        ws.send(JSON.stringify({clientContent: {turns: [{role: 'user', parts: [{text: '(Kamal just picked up. Start.)'}]}], turnComplete: true}}));
        timer = setInterval(updates, 3000);
        return;
      }
      if (m.toolCall) return (m.toolCall.functionCalls || []).forEach(tool);
      const sc = m.serverContent; if (!sc) return;
      for (const p of sc.modelTurn?.parts || []) if (p.inlineData?.data) play(unb64(p.inlineData.data), +(p.inlineData.mimeType.match(/rate=(\d+)/)?.[1] || 24000));
      if (sc.inputTranscription?.text) { heard += sc.inputTranscription.text; say(`<span class="hint">You:</span> ${esc(heard.slice(-160))}`) }
      if (sc.outputTranscription?.text) { spoke += sc.outputTranscription.text; say(esc(spoke.slice(-200))) }
      if (sc.interrupted) stopPlayback();
      if (sc.turnComplete || sc.interrupted) { heard = ''; spoke = '' }
    };
    ws.onclose = () => endCall(true);
    ws.onerror = () => endCall(true);
  }

  // a reply that lands during the call is told at the next pause
  function updates() {
    if (!ws || sources.length || Date.now() - quietSince < 3000 || heard) return;
    const fresh = items().filter(i => !told.has(i.id + '|' + i.what));
    if (!fresh.length) return;
    fresh.forEach(i => told.add(i.id + '|' + i.what));
    ws.send(JSON.stringify({clientContent: {turns: [{role: 'user', parts: [{text: `(Update, tell him briefly now:\n${fresh.map(line).join('\n')})`}]}], turnComplete: true}}));
  }

  function endCall(dropped) {
    if (!ws && !mic) return;
    const w = ws; ws = null; clearInterval(timer);
    try { w?.close() } catch {}
    stopPlayback(); mic?.getTracks().forEach(t => t.stop()); mic = null;
    try { ctx?.close() } catch {}
    document.body.classList.remove('oncall'); $('me').classList.remove('ringing'); mood('');
    say(dropped ? 'Call dropped. Tap me to call again.' : 'Bye. Tap me when you want to talk.', 4000);
  }
  window.startCall = startCall; window.endCall = () => endCall(false);
})();
