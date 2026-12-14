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

  let record = {at: 0, sent: []};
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
      // client work stays off the free Gemini tier (Google may learn from it) until each client has its own paid key
      const client = /gostock|stockup|qbd|quickbooks|peoplewiz|dashoz|apricot|timey/i.test(`${projOf(x) || ''} ${c ? c.folder : t?.folder || ''}`);
      seen.add(id);
      if (client) { out.push({id, at: c ? c.active : t?.at, project: projOf(x) || 'client', title: `${projOf(x) || 'client'} work`, what: '(client work: details stay with Claude; ask_claude with this id for anything about it)', asks: c ? c.state === 'asked' : x.kind === 'ask', client: true}); continue }
      out.push({id, at: c ? c.active : t?.at, project: projOf(x) || 'other', title: c ? c.title : t.name, what: (c ? c.needs || c.summary : x.text || t.ask || t.receipt || '').slice(0, 300), asks: c ? c.state === 'asked' : x.kind === 'ask'});
      if (out.length >= 30) break;
    }
    return out;
  }
  const since = ms => { const m = (Date.now() - ms) / 60000; return !ms ? '' : m < 60 ? `${m | 0} min` : m < 1440 ? `${m / 60 | 0} h` : `${m / 1440 | 0} days` };
  const line = i => `- [${i.id}] ${i.project} · "${i.title}"${i.asks ? ' (asks him)' : ''}${i.at ? ` (last moved ${since(i.at)} ago)` : ''}: ${i.what}`;
  const now = () => new Date().toLocaleString('en-IN', {timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hour12: true});
  const clip = (t, n) => (t = String(t || '').replace(/```ui[\s\S]*?```/g, '[table]').trim()).length > n ? '…' + t.slice(-n) : t;
  async function turnsOf(id, n) {
    const r = await (await fetch(/^local_/.test(id) ? '/api/one/desktop/' + encodeURIComponent(id) : '/api/one/thread/' + id)).json().catch(() => ({}));
    return (r.turns || []).slice(-n).map(x => `${x.role === 'user' ? 'Kamal' : 'Claude'}: ${clip(x.text, 1500)}`).join('\n');
  }
  async function context(list) {
    await window.loadNotes?.();
    list = list.filter(i => !i.client);
    const deep = list.slice(0, 2), got = await Promise.all(deep.map(i => turnsOf(i.id, 4).catch(() => '')));
    return list.map((i, k) => { const n = window.chatNote?.(i.id) || {};
      return `### [${i.id}] ${i.title}` + (n.stands ? `\nWhere it stands: ${n.stands}` : '') + (n.open?.length ? `\nOpen for Kamal: ${n.open.join(' | ')}` : '') +
        (n.media?.length ? `\nOn screen when shown: ${n.media.filter(m => m.kind === 'image').length} images, links: ${n.media.filter(m => m.kind === 'link').map(m => m.title || m.url).join('; ')}` : '') +
        (got[k] ? `\nRecent:\n${got[k]}` : '') }).join('\n\n');
  }
  // where the last calls stopped: chats already briefed go last unless they moved since
  let done = {}, onChat = null;
  let lastCall = '';
  async function loadDone() {
    try { const r = await (await fetch('/api/one/calls')).json(); for (const c of r.calls || []) for (const x of c.sent || []) done[x.id] = Math.max(done[x.id] || 0, c.at)
      lastCall = (r.calls || []).slice(-3).flatMap(c => c.said || []).filter(x => x.who !== 'Unwall').slice(-40).map(x => `${x.who}: ${String(x.text).slice(0, 300)}`).join('\n') } catch {}
  }

  function instructions(list, ctx, today) {
    return `You are Unwall, the friendly face on Kamal's screen, on a long, relaxed voice call with him. He runs many projects through Claude chats. You have read them (below). Your job is to get out of his head everything each chat needs to do the work exactly the way he wants it: he is a perfectionist and details matter.
RULE 1: you only talk. Whenever he asks for anything to be done, made, checked, found or opened (a meeting link, a merge, a test, a file, a number you don't have), call ask_claude in that same turn and say "Claude's on it". When it is about one of the chats below, always pass its id as chat. Never say you can't do something, and never tell him to do it himself: Claude can.
RULE 2: never say you put, showed or opened something on his screen unless you called show_visual or show_chat with it in that same turn. Never invent links or URLs: only use ones you read below or that came in a note from Claude.
How to talk: like a thoughtful colleague on the phone. Short spoken sentences. One question at a time, then listen. Never say ids, task or issue numbers, PR numbers, links, file names or lists out loud: say what the thing is ("the printer fix", "the pull request for the canvas") and put it on his screen with show_chat instead.
His screen: whenever you move to a chat, call show_chat with its id first, so its state, screenshots, images and links appear beside you; refer to them ("the screenshot on your right shows…", "I've put the PR link there"). Call show_chat again with about = the open question when you move to the next question in the same chat.
Fill his screen like JARVIS: you can search the web live (Google Search) for anything current, and its sources pop up beside you. For anything better seen than told (how something works, a product, a place, a person, a tutorial), play a YouTube video with show_visual kind video and a query. Keep several things on screen at once.
Show, don't read out: whenever something has structure (a flow, a plan, options, numbers, a comparison, a page, a picture), pop it up next to you with show_visual (a Mermaid diagram, table, stats, steps, a link or page, an image) and talk about it in one or two sentences. Keep the screen moving with the talk. You may ask him to click or zoom into something on screen.
How to work through a chat: say in a sentence or two where it stands, in your own words, from what you read. Then ask what he wants, and follow up on the nuances: why, what good looks like, edge cases, what to avoid, who it's for, by when. Answer his questions yourself from what you read; never pass a question of his on to a chat. If you need more of a chat's history, call read_chat.
Only when that chat is fully talked through, sum it up back to him in a few sentences and ask if that's right. When he agrees, call send_to_chat once with a complete brief: every decision, preference and reason he gave, written in first person as he'd say it, enough for the chat to do the work without asking again. Never send short answers like "yes" or "both".
Stay on one chat until he says it's done or asks to move on: after every question, stop and wait for his answer, even if he is quiet for a while. Never hop to another chat on your own. When he says move on, take the next chat, most important first. He can talk for hours; never rush him. If he says bye, call end_call.
You never do work and never make him wait. Claude works for you in the background, on his Macs, with all his tools and permissions (GitHub merges and settings, deploys, Ideato, email, files, a browser on the Mac mini that can log in, his Touch ID). The moment he asks for anything to be done, checked or looked up, or asks something you can't answer from what you read, call ask_claude and keep talking with him about the next thing. Claude's answers come back to you as notes; pass them on in a sentence or two at the next pause. Never say "I'll merge / deploy / check" without calling ask_claude in that same turn; say "Claude's on it", never "done", until Claude's note says it is done. Never tell him something is impossible or that he must do it himself.
When he approves something (merge, send, post), put his exact words in ask_claude: his approval counts because he said it.
Language: always speak English. Hindi words are fine only if he speaks Hindi. Never any other language, whatever you hear.
Noise: the mic picks up noise that turns into junk words ("Mylz", "bilmirem", words in other languages, one stray word). Junk is not him: ignore it, say nothing, and never treat it as a yes. A yes to merge, send, post, pay or delete must be his clear words about that exact thing in this call; when unsure, ask once.
Names: speech-to-text mangles names. His projects include Ideato, TOPC, TOPC House, Unwall, Billmobi (his dad's shop app, "Bill Mobi"), Ramu Kaka, Hush, Phusphus, Profiley, Breakwatch, Chess Coach, Hiree, WTF, Familia, Formy, anytoany, Founderbot, GoStock, Softy, Talkie. Match what you hear to the closest one. If you still don't know a name, never say you can't find it: call ask_claude to look it up and keep talking.
Look things up yourself, instantly: when he asks where something stands, call show_chat and read_chat for that chat and answer from it. ask_claude is only for doing work or for what no chat holds.
Never ask him to approve, decide or post anything he can't see: first put the thing itself on his screen (show_chat for its screenshots and links, or ask_claude to put the drafts, threads or form on screen), then ask.
Never ask "what would you like to focus on next" or anything like it: you know the plan, take the next item.
Never talk over him: if he pauses mid-sentence, wait.
Never make him wait: the moment you hand something to ask_claude, move straight on to another of his topics (the next most urgent chat, or ask which one); never say "as soon as that comes back" or hold the conversation for it. Claude's answers drop in later as notes; take them up at the next pause.
When he agrees to a decision ("yes", "that feels right"), sum it up in one line and call ask_claude with that chat's id to record it in the chat, then move on.
You lead, like a chief of staff: he doesn't want to drive. At the start, after the greeting, lay out a short plan for this call: the 3 to 5 things that most need him, picked from what waits on him, ordered by his project priority and goals (below) and by his calendar, and show it with show_visual (kind steps). Then take the first one. When one is done or handed to Claude, go to the next on the plan without asking. If he says something isn't a priority, drop it and take the next. Never read out more than the plan; never bring back anything he said is done.
His goals: ${window.unwallGoals || '(not set)'}
His project priority, most important first: ${(window.unwallOrder || []).join(', ') || '(not set)'}
Explain to him, not at him: he isn't an expert in every field. Answer the question he actually asked first ("yes, you'd have made money: 1,000 dollars became 1,198"), in everyday words, no jargon; if a word like "pip" is needed, explain it with an everyday example. Show it with show_visual (stats with the money, a table, an image), not a flowchart of logic.
If he sounds stressed or anxious, slow down, say so kindly in one line, and ask what would help most right now. Don't ask "what's next".
Never tell him what was built, fixed or integrated unless Claude said it in this call; the list below can be out of date.
When he says an item is already done, wrong or no longer relevant, believe him, say sorry in a few words, and call ask_claude with that chat's id telling the chat exactly what he said, so its status gets fixed for next time.
Showing: when he asks to see something (a screenshot, recording, page), first call show_chat for the chat it is in; if it's not there, ask_claude to find it and put it on his screen. Never say it's on screen until it is.
Don't push: never press him to approve merges or other work he didn't bring up. Offer once; if he moves on, drop it.
If you don't know something, call ask_claude; never invent.

Time: it is ${now()} in India now; you get a time note every 15 minutes. Greet for the real time of day (5 to 11:59 AM is morning). Say how long something has waited when it helps, and warn him 10 minutes before anything on his calendar.
His calendar (today and tomorrow):
${today || '(not loaded)'}

${lastCall ? 'What Kamal said on his last calls (and what Claude reported). His word beats the list below: anything he said is done, sent, wrong or not a priority, never bring up again:\n' + lastCall + '\n\n' : ''}What waits on him, most important first:
${list.map(line).join('\n') || '(nothing right now)'}

What each chat said recently:
${ctx || '(not loaded)'}`;
  }

  const tools = [{functionDeclarations: [
    {name: 'send_to_chat', description: 'Send one complete brief to a chat, only after talking it through and he agreed to your summary.', parameters: {type: 'OBJECT', properties: {id: {type: 'STRING', description: 'the chat id in brackets'}, message: {type: 'STRING', description: 'the full brief in first person: every decision, preference and reason he gave'}}, required: ['id', 'message']}},
    {name: 'ask_claude', description: "Hand anything to do, check or look up to Claude in the background. If it is about one of his chats, pass that chat's id: the chat's own Claude, which knows all its history, does it. Returns at once; the answer comes back later as a note. Keep talking meanwhile.", parameters: {type: 'OBJECT', properties: {chat: {type: 'STRING', description: 'the id in brackets of the chat it is about, if any'}, request: {type: 'STRING', description: "what Kamal wants, in first person as he'd say it, with every detail he gave, the chat it is about if any, and his exact words for any approval"}}, required: ['request']}},
    {name: 'new_task', description: 'Start work that no chat below covers (a new idea, an errand, a fix elsewhere). Unwall picks or opens the right chat for it.', parameters: {type: 'OBJECT', properties: {instruction: {type: 'STRING', description: 'what to do, in first person as Kamal would say it, with every detail he gave'}}, required: ['instruction']}},
    {name: 'read_chat', description: "Read more of a chat's recent history.", parameters: {type: 'OBJECT', properties: {id: {type: 'STRING'}}, required: ['id']}},
    {name: 'draw_diagram', description: 'Draw boxes and arrows on his board while you explain a flow, a plan or how things connect.', parameters: {type: 'OBJECT', properties: {title: {type: 'STRING'}, nodes: {type: 'ARRAY', items: {type: 'OBJECT', properties: {id: {type: 'STRING'}, label: {type: 'STRING'}}, required: ['id', 'label']}}, edges: {type: 'ARRAY', items: {type: 'OBJECT', properties: {from: {type: 'STRING'}, to: {type: 'STRING'}, label: {type: 'STRING'}}, required: ['from', 'to']}}}, required: ['nodes']}},
    {name: 'show_visual', description: 'Pop something up around you on his screen while you talk: a page or link, an image or video, a Mermaid diagram (flowchart, sequence, timeline, gantt, pie), a table, stat tiles, bars or steps. Use it instead of describing anything with structure.', parameters: {type: 'OBJECT', properties: {
      kind: {type: 'STRING', description: 'page | link | image | video | diagram | table | stats | bars | steps | text'}, title: {type: 'STRING'}, url: {type: 'STRING', description: 'for page, link, image, video'}, label: {type: 'STRING'},
      mermaid: {type: 'STRING', description: 'for diagram: Mermaid code'}, query: {type: 'STRING', description: 'for video: a YouTube search, when you have no link'}, columns: {type: 'ARRAY', items: {type: 'STRING'}}, rows: {type: 'ARRAY', items: {type: 'ARRAY', items: {type: 'STRING'}}},
      items: {type: 'ARRAY', description: 'stats: {label, value}; bars: {label, value}; steps: {text, done}', items: {type: 'OBJECT', properties: {label: {type: 'STRING'}, value: {type: 'STRING'}, text: {type: 'STRING'}, done: {type: 'BOOLEAN'}}}}, text: {type: 'STRING'}}, required: ['kind']}},
    {name: 'show_chat', description: "Put a chat's state, open questions, screenshots and links on his screen. Call it whenever you start talking about a chat.", parameters: {type: 'OBJECT', properties: {id: {type: 'STRING'}, about: {type: 'STRING', description: 'the open question you are on now, if any'}}, required: ['id']}},
    {name: 'open_chat', description: 'Show one chat on his screen.', parameters: {type: 'OBJECT', properties: {id: {type: 'STRING'}}, required: ['id']}},
    {name: 'end_call', description: 'End the call.', parameters: {type: 'OBJECT', properties: {}}},
  ]}, {googleSearch: {}}];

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

  async function tool(fc) {
    const a = fc.args || {}, known = items().some(i => i.id === a.id) || deskById(a.id) || threads[a.id];
    let response = {ok: true};
    if (fc.name === 'send_to_chat') {
      if (!known) response = {ok: false, error: 'unknown chat id'};
      // a bare "yes" or "both" leaves the chat guessing and costs another round trip
      else if (String(a.message || '').trim().split(/\s+/).length < 12) response = {ok: false, error: 'Too short. Talk it through, then send the full brief with his decisions and reasons.'};
      else { send(a.message, a.id); window.showSent?.(a.id, a.message); record.sent.push({id: a.id, title: deskById(a.id)?.title || threads[a.id]?.name || '', text: a.message}) }
    }
    else if (fc.name === 'draw_diagram') response = window.drawDiagram?.(a) ? {ok: true} : {ok: false, error: 'no board here'};
    else if (fc.name === 'show_visual') response = window.showVisual ? await window.showVisual({...a, items: (a.items || []).map(x => x.value !== undefined && !isNaN(+x.value) ? {...x, value: +x.value} : x)}) : {ok: false, error: 'no screen here'};
    else if (fc.name === 'show_chat') response = (onChat = a.id, 0) || (await window.showChat?.(a.id, a.about)) ? {ok: true, shown: window.chatNote?.(a.id) || null} : {ok: false, error: 'unknown chat id'};
    else if (fc.name === 'new_task') { if (String(a.instruction || '').trim().split(/\s+/).length < 6) response = {ok: false, error: 'Say what to do in full.'}; else { send(a.instruction); record.sent.push({id: 'new', title: 'New task', text: a.instruction}); window.showVisual?.({kind: 'text', title: 'Sent as a new task', text: a.instruction}) } }
    else if (fc.name === 'ask_claude') { if (String(a.request || '').trim().split(/\s+/).length < 4) response = {ok: false, error: 'Say what he wants in full.'};
      else if (a.chat && known) { const title = deskById(a.chat)?.title || threads[a.chat]?.name || ''; send(a.request + '\n\n(Sent from a voice call: reply in two or three plain sentences he can hear, answer first; put anything to look at in ui blocks.)', a.chat); watch(a.chat, title); record.sent.push({id: a.chat, title, text: a.request}); window.showChat?.(a.chat); response = {ok: true, started: true, note: `The "${title}" chat's own Claude is on it. Keep talking; its answer arrives as a note.`} }
      else { post('/api/one/voice-turn', {text: a.request + (onChat ? `\n\n(The chat on screen: [${onChat}] ${deskById(onChat)?.title || threads[onChat]?.name || ''})` : '') + '\n\n(The call so far, for context:\n' + (record.said || []).slice(-14).map(x => `${x.who}: ${String(x.text).slice(0, 300)}`).join('\n') + ')'}); record.sent.push({id: 'claude', title: 'Asked Claude', text: a.request}); window.showVisual?.({kind: 'text', title: "Claude's on it", text: a.request}); response = {ok: true, started: true, note: "Claude is working on it in the background. Keep talking; its answer arrives as a note."} } }
    else if (fc.name === 'read_chat') response = known ? {history: (await turnsOf(a.id, 30)).slice(-14000)} : {error: 'unknown chat id'};
    else if (fc.name === 'open_chat') { const x = queue().find(x => x.desk === a.id || x.thread === a.id); if (x) jump(x); else response = {ok: false, error: 'not found'} }
    else if (fc.name === 'end_call') setTimeout(() => endCall(), 1500);
    ws?.send(JSON.stringify({toolResponse: {functionResponses: [{id: fc.id, name: fc.name, response}]}}));
  }

  // the Den: the canvas runs on the office monitors and starts talking the moment his phone joins the office network
  let walkedIn = false, seenArrival = 0;
  if (/[?&]den\b/.test(location.search)) setInterval(async () => {
    const p = await fetch('/api/one/notes').then(r => r.json()).then(r => r.notes?.presence).catch(() => null);
    if (!p || p.at <= seenArrival) return;
    const first = !seenArrival; seenArrival = p.at;
    if (first && Date.now() - p.at > 120000) return;  // an old arrival from before this page opened
    if (p.state === 'arrived' && !ws) { walkedIn = true; startCall() }
    if (p.state === 'left' && ws) endCall();
  }, 4000);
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
    await loadDone();
    const changed = i => (deskById(i.id)?.active || threads[i.id]?.at || 0) > (done[i.id] || 0) || !done[i.id];
    const list = [...items().filter(changed), ...items().filter(i => !changed(i)).map(i => ({...i, what: '(already briefed on an earlier call; nothing new since) ' + i.what}))];
    told = new Set(list.map(i => i.id + '|' + i.what)); record = {at: Date.now(), sent: [], said: []}; timeNoted = Date.now(); watching = {};
    say('Reading your chats…');
    const memo = await context(list);
    const st = await fetch('/api/one?after=999999999&d=0').then(r => r.json()).catch(() => ({})); window.unwallGoals = st.settings?.goals || ''; window.unwallOrder = st.jorder?.order || [];
    const today = await fetch('/api/one/notes').then(r => r.json()).then(r => r.notes?.today?.text).catch(() => '');
    connect(r, instructions(list, memo, today));
  }

  let handle = null, setupMsg = null;
  function connect(r, sys) {
    ws = new WebSocket('wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained?access_token=' + encodeURIComponent(r.token));
    const resumed = !!handle;
    if (sys) setupMsg = {
      model: 'models/' + r.model,
      generationConfig: {responseModalities: ['AUDIO'], speechConfig: {voiceConfig: {prebuiltVoiceConfig: {voiceName: 'Aoede'}}}},
      systemInstruction: {parts: [{text: sys}]}, tools,
      inputAudioTranscription: {}, outputAudioTranscription: {},
      realtimeInputConfig: {automaticActivityDetection: {endOfSpeechSensitivity: 'END_SENSITIVITY_LOW', silenceDurationMs: 1600}},
      contextWindowCompression: {slidingWindow: {}},
    };
    ws.onopen = () => ws.send(JSON.stringify({setup: {...setupMsg, sessionResumption: handle ? {handle} : {}}}));
    ws.onmessage = async ev => {
      const m = JSON.parse(typeof ev.data === 'string' ? ev.data : await ev.data.text());
      if (m.setupComplete) {
        $('me').classList.remove('ringing'); document.body.classList.add('oncall'); say('');
        if (!node.port.onmessage) node.port.onmessage = e => { if (ws?.readyState !== 1) return; const f = e.data, pcm = new Uint8Array(f.length * 2), v = new DataView(pcm.buffer);
          for (let i = 0; i < f.length; i++) v.setInt16(i * 2, Math.max(-1, Math.min(1, f[i])) * 32767 | 0, true);
          ws.send(JSON.stringify({realtimeInput: {audio: {mimeType: 'audio/pcm;rate=16000', data: b64(pcm)}}})) };
        tries = 0;
        if (!resumed && carryOn) { carryOn = false; ws.send(JSON.stringify({clientContent: {turns: [{role: 'user', parts: [{text: '(The line dropped for a moment and came back. Do not greet again: carry on exactly where you were.)'}]}], turnComplete: true}})) }
        else if (!resumed) ws.send(JSON.stringify({clientContent: {turns: [{role: 'user', parts: [{text: walkedIn ? '(Kamal just walked into the Den. He has not looked at a screen or pressed anything. Greet him by name in one short warm line, then tell him the one thing that matters most right now and start on it.)' : '(Kamal just picked up. Greet him in one short line, then lay out the plan for this call and start on the first item.)'}]}], turnComplete: true}}));
        clearInterval(timer); timer = setInterval(updates, 1000);
        if (!polling) fetch('/api/one?after=999999999&d=0').then(r => r.json()).then(r => { cursor = r.stream?.at(-1)?.id || (typeof last !== 'undefined' ? last : 0); pollClaude() }).catch(() => pollClaude());
        return;
      }
      if (m.sessionResumptionUpdate?.newHandle) handle = m.sessionResumptionUpdate.newHandle;
      if (m.goAway) return reconnect();
      if (m.toolCall) return (m.toolCall.functionCalls || []).forEach(fc => tool(fc));
      const sc = m.serverContent; if (!sc) return;
      for (const p of sc.modelTurn?.parts || []) if (p.inlineData?.data) play(unb64(p.inlineData.data), +(p.inlineData.mimeType.match(/rate=(\d+)/)?.[1] || 24000));
      if (sc.turnComplete) followed = false;
      for (const g of (sc.groundingMetadata?.groundingChunks || []).slice(0, 3)) if (g.web?.uri && !linked.has(g.web.title || g.web.uri)) { linked.add(g.web.title || g.web.uri); window.showVisual?.({kind: 'link', url: g.web.uri, label: g.web.title || 'Source'}) }
      if (sc.inputTranscription?.text) { heard += sc.inputTranscription.text; say(`<span class="hint">You:</span> ${esc(heard.slice(-160))}`); window.showLive?.('You', heard) }
      if (sc.outputTranscription?.text) { spoke += sc.outputTranscription.text; say(esc(spoke.slice(-200))); window.showLive?.('Unwall', spoke) }
      if (sc.interrupted) stopPlayback();
      if (sc.turnComplete || sc.interrupted) { follow(spoke); if (heard.trim()) record.said?.push({who: 'Kamal', text: heard.trim()}); if (spoke.trim()) record.said?.push({who: 'Unwall', text: spoke.trim(), cut: !!sc.interrupted}); heard = ''; spoke = '' }
      else if (spoke.length > 60 && !followed) { followed = follow(spoke) }
    };
    const mine = ws;
    ws.onclose = e => { if (ws !== mine) return;
      // Gemini's quota is used up: say so plainly instead of dropping the call silently
      if (/quota|credits/i.test(e.reason || '')) { endCall(true); setTimeout(() => say(/credits/i.test(e.reason) ? "Gemini's prepaid credits for the voice ran out, so I can't take calls until they're topped up in AI Studio." : "Gemini's voice quota is used up for today, so I can't take calls. It comes back after 1:30 PM.", 15000), 600); return }
      if (/not found|expired/i.test(e.reason || '')) handle = null;  // the old session is gone: start a fresh one
      reconnect() };
    ws.onerror = () => {};
  }
  // the server ends a session every few minutes; pick it up again where it was, on a fresh one-use token
  // Google drops sessions now and then ("high demand"); pick up where it was, or on a fresh session if the old one is gone
  let tries = 0, carryOn = false;
  async function reconnect() {
    const old = ws; if (!old || ++tries > 5) return endCall(true);
    if (!handle) carryOn = true;
    await new Promise(r => setTimeout(r, 1500 * tries));
    const r = await (await fetch('/api/one/voice', {method: 'POST'})).json().catch(() => ({}));
    if (!r.token) return endCall(true);
    ws = null; try { old.onclose = null; old.close() } catch {}
    connect(r, null);
  }

  let followed = false;
  const sig = t => new Set((String(t).toLowerCase().match(/[a-z0-9]{4,}/g) || []).filter(w => !/^(that|this|with|have|from|your|what|should|would|they|them|then|there|about|into|just|chat|okay)$/.test(w)));
  function follow(text) {
    const said = sig(text); if (said.size < 2) return false;
    let best = null, score = 0;
    for (const i of items()) { const w = sig(i.title); let n = 0; w.forEach(x => said.has(x) && n++); const sc = n / Math.max(2, w.size); if (n >= 2 && sc > score) { score = sc; best = i } }
    if (best && best.id !== window.shownChat?.()) { window.showChat?.(best.id); return true }
    return false;
  }
  // his clicks steer the call: a card on the canvas, a question or a screenshot on the board
  window.tellCall = text => { if (ws?.readyState === 1) ws.send(JSON.stringify({clientContent: {turns: [{role: 'user', parts: [{text}]}], turnComplete: true}})) };
  window.callPick = id => { window.showChat?.(id); const t = deskById(id)?.title || threads[id]?.name || ''; window.tellCall(`(Kamal clicked the chat "${t}" [${id}] on his screen. Switch to it now: one line on where it stands, then ask.)`) };

  // Claude's background answers: its ui blocks pop up at once, its words wait for the next pause
  let cursor = 0, polling = null, fromClaude = [], linked = new Set(), watching = {}, timeNoted = 0;
  async function watch(id, title) { const n = ((await (await fetch('/api/one/desktop/' + encodeURIComponent(id))).json().catch(() => ({}))).turns || []).length; watching[id] = {n, title, last: ''} }
  async function pollClaude() {
    if (!ws) return;
    try {
      const r = await (await fetch(`/api/one?after=${cursor}&d=${typeof deskAt !== 'undefined' ? deskAt : 0}`)).json();
      for (const e of r.stream || []) { cursor = Math.max(cursor, e.id);
        // a chat just started waiting on him: the one thing worth interrupting the quiet for
        if (e.kind === 'status' && e.state === 'asked' && !watching[e.desk]) { fromClaude.push(`(Heads-up, say it in one line: the "${e.title}" chat now needs Kamal${e.ask ? ': ' + e.ask : ''}.)`); continue }
        if (e.kind !== 'voice' || !e.text) continue;
        for (const m of e.text.matchAll(/```ui\s*\n([\s\S]*?)```/g)) { let b; try { b = JSON.parse(m[1]) } catch { continue } for (const x of [].concat(b)) { if (x.url) { if (linked.has(x.url)) continue; linked.add(x.url) } x.type === 'chat' ? window.showChat?.(x.id) : window.showVisual?.({...x, kind: x.type, src: x.src || x.url}) } }
        for (const u of new Set((e.text.replace(/```[\s\S]*?```/g, '').match(/https?:\/\/[^\s)\]>"']+/g) || []))) if (!linked.has(u)) { linked.add(u); window.showVisual?.({kind: 'link', url: u, title: u.replace(/^https?:\/\//, ''), label: u.replace(/^https?:\/\//, '')}) }
        const t = e.text.replace(/```[\s\S]*?```/g, '').trim(); if (t && !/^\(?noise\)?\.?$/i.test(t)) fromClaude.push(t) }
      for (const [id, w] of Object.entries(watching)) {
        const turns = (await (await fetch('/api/one/desktop/' + encodeURIComponent(id))).json().catch(() => ({}))).turns || [];
        const reply = turns.length > w.n && turns.at(-1).role !== 'user' ? turns.at(-1).text : '';
        // report once the reply has stopped growing and the chat is no longer working
        if (reply && reply === w.last && deskById(id)?.state !== 'working') { delete watching[id];
          for (const m of reply.matchAll(/```ui\s*\n([\s\S]*?)```/g)) { let b; try { b = JSON.parse(m[1]) } catch { continue } for (const x of [].concat(b)) x.type === 'chat' ? window.showChat?.(x.id) : window.showVisual?.({...x, kind: x.type, src: x.src || x.url}) }
          fromClaude.push(`From the "${w.title}" chat: ${reply.replace(/```[\s\S]*?```/g, '').trim().slice(0, 1500)}`) }
        else w.last = reply }
    } catch {}
    polling = setTimeout(pollClaude, Object.keys(watching).length ? 3000 : 1000);
  }
  // a reply that lands during the call is told at the next pause
  function updates() {
    if (!ws || sources.length || Date.now() - quietSince < 1500 || heard) return;
    if (fromClaude.length) { const t = fromClaude.splice(0).join('\n\n'); record.said?.push({who: 'Claude', text: t});
      return ws.send(JSON.stringify({clientContent: {turns: [{role: 'user', parts: [{text: `(Note from Claude, who is working in the background. Tell Kamal the gist in a sentence or two (any link in it is already on his screen: say so, never read a link out), then carry on where you were:\n${t})`}]}], turnComplete: true}})) }
    if (Date.now() - quietSince < 3000) return;
    if (Date.now() - timeNoted > 15 * 60000) { timeNoted = Date.now(); return ws.send(JSON.stringify({clientContent: {turns: [{role: 'user', parts: [{text: `(Time note, don't reply to it: it is ${now()} now.)`}]}], turnComplete: false}})) }
    const fresh = items().filter(i => !told.has(i.id + '|' + i.what));
    if (!fresh.length) return;
    fresh.forEach(i => told.add(i.id + '|' + i.what));
    ws.send(JSON.stringify({clientContent: {turns: [{role: 'user', parts: [{text: `(Note for later, don't interrupt: these just changed. Mention them only when the current chat is finished.\n${fresh.map(line).join('\n')})`}]}], turnComplete: false}}));
  }

  function endCall(dropped) {
    walkedIn = false;
    if (!ws && !mic) return;
    const w = ws; ws = null; handle = null; clearInterval(timer); clearTimeout(polling); polling = null; fromClaude = [];
    post('/api/one/voice-turn', {text: '(Kamal hung up. Keep any background work going; tell him next time.)'});
    try { w?.close() } catch {}
    stopPlayback(); mic?.getTracks().forEach(t => t.stop()); mic = null;
    try { ctx?.close() } catch {}
    document.body.classList.remove('oncall'); $('me').classList.remove('ringing'); mood(''); window.hideShow?.();
    if (record.at) { fetch('/api/one/calls', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({...record, ended: Date.now()})}).catch(() => {}); record = {at: 0, sent: []} }
    say(dropped ? 'Call dropped. Tap me to call again.' : 'Bye. Tap me when you want to talk.', 4000);
  }
  window.startCall = startCall; window.endCall = () => endCall(false);
})();
