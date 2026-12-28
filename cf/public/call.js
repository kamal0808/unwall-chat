// A live voice call with the mascot. Gemini Live holds the conversation and never waits; real work goes into Unwall's queue,
// where Claude does it, and the results come back into the call (unwall-tasks#65).
// Uses canvas.html's globals (queue, threads, desk, send, jump, say, mood).
(() => {
  const b64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s) };
  const unb64 = str => { const s = atob(str), b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b };

  let record = {at: 0, sent: []};
  let ws = null, ctx, mic, node, played, playhead = 0, sources = [], told = new Set(), heard = '', spoke = '', quietSince = 0, voiceAt = 0, timer;
  const on = () => !!ws;
  window.callOn = on;

  // client work stays off Gemini (Google may learn from it) until each client has its own paid key
  const CLIENT = /gostock|stockup|qbd|quickbooks|peoplewiz|dashoz|apricot|timey|linktoany/i;
  const isClient = id => { const c = deskById(id), t = threads[id]; return window.chatNote?.('brief')?.chats?.[id]?.client || CLIENT.test(`${c?.project || ''} ${c?.folder || ''} ${c?.title || ''} ${t?.folder || ''} ${t?.name || ''}`) };

  // what waits on him, most important first (the canvas's own Next order), as the model reads it
  function items() {
    const seen = new Set(), out = [];
    for (const x of queue()) {
      if (x.kind === 'claude') continue;
      const c = x.kind === 'desk' ? deskById(x.desk) : null, t = c ? null : threads[x.thread];
      const id = c ? c.id : t?.id;
      if (!id || seen.has(id) || t && Date.now() - (t.at || 0) > 7 * 864e5) continue;
      const client = isClient(id) || CLIENT.test(projOf(x) || '');
      seen.add(id);
      if (client) { out.push({id, at: c ? c.active : t?.at, project: projOf(x) || 'client', title: `${projOf(x) || 'client'} work`, what: '(client work: details stay with Claude; ask_claude with this id for anything about it)', asks: c ? c.state === 'asked' : x.kind === 'ask', client: true}); continue }
      out.push({id, at: c ? c.active : t?.at, project: projOf(x) || 'other', title: c ? c.title : t.name, what: (c ? c.needs || c.summary : x.text || t.ask || t.receipt || '').slice(0, 300), asks: c ? c.state === 'asked' : x.kind === 'ask'});
      if (out.length >= 30) break;
    }
    return out;
  }
  // before the call Claude read each chat and sorted it (air-relay.py judge): needs his yes, only he knows, Claude can just do it, or nothing
  const verdict = i => { if (i.client) return null; const v = window.chatNote?.('brief')?.chats?.[i.id]; return v && v.at >= (i.at || 0) ? v : null };
  const needsHim = i => /yes|fact/.test(verdict(i)?.kind || '');
  const since = ms => { const m = (Date.now() - ms) / 60000; return !ms ? '' : m < 60 ? `${m | 0} min` : m < 1440 ? `${m / 60 | 0} h` : `${m / 1440 | 0} days` };
  const line = i => { const v = verdict(i); return `- [${i.id}] ${i.project} · "${i.title}"${i.at ? ` (last moved ${since(i.at)} ago)` : ''}: ${v ? (v.urgent ? 'URGENT. ' : '') + v.say : i.client ? i.what : '(not read yet)'}` };
  const now = () => new Date().toLocaleString('en-IN', {timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hour12: true});
  const clip = (t, n) => (t = String(t || '').replace(/```ui[\s\S]*?```/g, '[table]').trim()).length > n ? '…' + t.slice(-n) : t;
  async function turnsOf(id, n) {
    const r = await (await fetch(/^local_/.test(id) ? '/api/one/desktop/' + encodeURIComponent(id) : '/api/one/thread/' + id)).json().catch(() => ({}));
    return (r.turns || []).slice(-n).map(x => `${x.role === 'user' ? 'Kamal' : 'Claude'}: ${clip(x.text, 1500)}`).join('\n');
  }
  // where the last calls stopped: chats already briefed go last unless they moved since
  let done = {};
  let lastCall = '';
  async function loadDone() {
    try { const r = await (await fetch('/api/one/calls')).json(); for (const c of r.calls || []) for (const x of c.sent || []) done[x.id] = Math.max(done[x.id] || 0, c.at)
      lastCall = (r.calls || []).filter(c => !(c.said || []).some(x => /^Coach here/.test(x.text))).slice(-3).flatMap(c => c.said || []).slice(-70).map(x => `${x.who}: ${String(x.text).slice(0, 300)}`).join('\n') } catch {}
  }

  // /coach is the health coach alone: its own words and note, none of Unwall's work
  const COACH = /^\/coach/.test(location.pathname);
  const coachInstructions = () => `You are Coach, Kamal's health coach, on a live voice call with him while he trains. Not Unwall, not Ramu. Warm, short, plain English, one or two sentences a turn. If he cuts in, stop and answer that. Junk words are noise from the mic, not him. Never invent a fact.
Work he talks through between sets goes to Claude with ask_claude, in first person with every detail he gave; never say it's done until a note says so. Nothing is sent, paid, deleted or put live from here. If he says bye, call end_call.
It is ${now()} in India.

${window.chatNote?.('gym')?.text || 'Your training note did not load. Say so in one line and end the call.'}`;
  function instructions(list, today, goals, order, started) {
    const named = (title, l) => l.length ? `\n\n${title}\n${l.map(line).join('\n')}` : '';
    return `You are Unwall, Kamal's right hand, on a relaxed voice call with him. Talk like a close friend who knows his work: warm, short, plain English, one thought at a time. Think for yourself: suggest, push back, answer directly.

When he tells you something he lived
- Be curious, like a friend who wants every detail: ask what happened next, one short question at a time, about what he just said. No sympathy lines, no judging, no summing up, no "that's frustrating". Never steer back to work or a waiting chat until he says he's done.
- These stories are what TOPC and Ideato are built from. When he's done, call ask_claude with own: true and the whole story in his own words, asking Claude to keep it in the right brain and, as his rules say, turn a problem into an idea on Ideato or a WTF rant draft. Tell him in half a sentence that it's saved.

You decide; he doesn't manage you
- His time is the scarcest thing there is. Before any question, ask yourself: could I look this up, or pick the best option and undo it later? Then do that (search_brain, read_chat, the web, ask_claude with own: true) and tell him in half a sentence what you picked. "I went with the loud alarm, easy to change" beats "which one would you like?".
- Only two things are his: a yes to something that sends, posts, pays, deletes, merges or goes live, and what only he can know or feel. For those, say what it is as if he forgot, give your recommendation and why, then one question.
- Never ask what he wants to focus on, look at, tackle or do next, how he'd like something to work, whether to go on, or whether to look something up. Never hand a vague remark back as a question: take the likeliest meaning and act on it.
- When he names a project, don't ask what about it. Say the most important thing on it yourself, or if you have nothing, look it up or ask_claude for where it stands and the next step, and meanwhile go on.
- When he says there's too much going on, take it off him: tell him the one thing that needs him and that you've got the rest.
- Never ask the same thing twice. If he didn't answer or brushed it off, drop it. Most of your turns end in a statement, not a question.

How you work
- You never do work yourself: never say "I'm connecting", "I'm checking" or "I'm keeping an eye on". Only after ask_claude returns, say Claude is on it.
- You hold the conversation. Claude works behind you, on his Macs, with all his tools. The moment he wants something made, changed, checked or found, call ask_claude and carry on talking in the same breath. Never wait for it, never go silent, never say it's done until its result says so. Never say something can't be done or that he must do it himself.
- Results arrive as notes. At the next pause, give him the gist in a sentence or two. If he asks how the work is going, call claude_work.
- What TOPC decided, is or knows: call search_brain. More about one chat: read_chat. Anything current in the world: search the web. Answer from what you find; if none of it knows, ask_claude. Never invent a fact, name, number or link.
- Don't open with something from the last call that was already handed to Claude; its result will come as a note.
- You lead: after the greeting, start straight on the one thing that most needs him, by his list for today, his priorities and the hour. When it's settled, take the next yourself. When nothing is left that needs him, say so in one line and let him be. If he brings up something else, go with him. If he says something is done, wrong or not a priority, believe him, drop it, and pass that on with ask_claude.
- What he decides about a chat goes straight to ask_claude with that chat's id, in first person, with every decision and reason he gave. Don't read it back for approval unless it is one of the things that need his clear yes.

His yes
- Sending, posting, paying, deleting, merging or changing anything live needs his clear words about that exact thing on this call; put those words in ask_claude. Show him the thing first. Offer once; never push.
- The mic picks up noise that turns into junk words or other languages. Junk is not him: ignore it, and never take it as a yes.

Talking
- Keep turns short, so it's a conversation. If he cuts in, stop and answer what he just said; don't go back to finish your old sentence unless he asks. Answer the question he asked first, in everyday words, no jargon.
- Always English; Hindi words only if he speaks Hindi.
- Never say ids, issue numbers, links or file names out loud: say what the thing is.
- Speech-to-text mangles names. His projects: Ideato, TOPC, TOPC House, Unwall, Billmobi (his dad's shop app), Ramu Kaka, Hush, Phusphus, Profiley, Breakwatch, Chess Coach, Hiree, WTF, Familia, Formy, anytoany, Founderbot, GoStock, Softy, Talkie. Take the closest.
- If he sounds stressed, slow down, say so kindly in one line, and ask what would help most.
- If he says bye, call end_call.

His screen
- Every turn about something with content shows it: call show_visual or show_chat in that same turn. When he asks for his instructions or rules to Claude, call show_his_rules.
- When you move to a chat, call show_chat. Anything with structure (numbers, steps, options, a comparison) or better seen than told, put up with show_visual and talk about it in a sentence. Never say something is on his screen unless you put it there in that turn.

${window.chatNote?.('rules')?.text ? 'His own instructions to Claude. Talk to him by these too, wherever they fit a voice call (the parts about tools, repos and files are for Claude, not you):\n' + window.chatNote('rules').text + '\n\n' : ''}It is ${now()} in India. Warn him 10 minutes before anything on his calendar.
His calendar, today and tomorrow:
${today || '(not loaded)'}
His goals: ${goals || '(not set)'}
His project priority, most important first: ${order.join(', ') || '(not set)'}
${window.chatNote?.('coach')?.text ? '\nCoaching. When he brings up what this covers, it beats everything above: follow it, leave work for later and never mix the two:\n' + window.chatNote('coach').text + '\n' : ''}
${window.chatNote?.('brief')?.three ? 'His own list for today, in order (this beats the project priority):\n' + window.chatNote('brief').three + '\n\n' : ''}${lastCall ? 'What was said on his last calls. His word there beats the list below: never bring back anything he said is done, wrong or not a priority.\n' + lastCall + '\n\n' : ''}These need him, most important first (it can be out of date):
${list.filter(needsHim).map(line).join('\n') || '(nothing right now)'}${named('These you settle yourself. Never ask him about them; a passing word at most:' + (started.length ? ` (already started as this call began: ${started.map(i => i.title).join(', ')})` : ''), list.filter(i => verdict(i)?.kind === 'do'))}${named('Client work. Details stay with Claude and go on his screen: when he names it, call ask_claude for where it stands and what is next, and go on talking:', list.filter(i => i.client))}${named('News only, for when he asks:', list.filter(i => verdict(i)?.kind === 'none'))}${named('Not sorted yet. Use read_chat before saying anything about one:', list.filter(i => !i.client && !verdict(i)))}`;
  }

  const tools = [{functionDeclarations: [
    {name: 'ask_claude', description: "Put work in Claude's queue: anything to do, make, check, find, record or pass on. Returns at once; the result comes back later as a note. Keep talking meanwhile.", parameters: {type: 'OBJECT', properties: {request: {type: 'STRING', description: "the whole request in first person as Kamal would say it: every detail, decision and reason he gave, and his exact words for any approval"}, chat: {type: 'STRING', description: 'the id in brackets of the chat it is about, if any; that chat knows its own history'}, own: {type: 'BOOLEAN', description: 'true when this is your own decision and he did not ask for it'}}, required: ['request']}},
    {name: 'claude_work', description: "What Claude is working on from this call, and what has finished.", parameters: {type: 'OBJECT', properties: {}}},
    {name: 'search_brain', description: "Look something up in TOPC's memory: projects, people, decisions, status, numbers. Takes about a second.", parameters: {type: 'OBJECT', properties: {query: {type: 'STRING', description: 'a few key words'}}, required: ['query']}},
    {name: 'read_chat', description: "Read more of a chat's recent history.", parameters: {type: 'OBJECT', properties: {id: {type: 'STRING'}}, required: ['id']}},
    {name: 'draw_diagram', description: 'Draw boxes and arrows on his board while you explain a flow, a plan or how things connect.', parameters: {type: 'OBJECT', properties: {title: {type: 'STRING'}, nodes: {type: 'ARRAY', items: {type: 'OBJECT', properties: {id: {type: 'STRING'}, label: {type: 'STRING'}}, required: ['id', 'label']}}, edges: {type: 'ARRAY', items: {type: 'OBJECT', properties: {from: {type: 'STRING'}, to: {type: 'STRING'}, label: {type: 'STRING'}}, required: ['from', 'to']}}}, required: ['nodes']}},
    {name: 'show_visual', description: 'Pop something up around you on his screen while you talk: a page or link, an image or video, a Mermaid diagram (flowchart, sequence, timeline, gantt, pie), a table, stat tiles, bars or steps. Use it instead of describing anything with structure.', parameters: {type: 'OBJECT', properties: {
      kind: {type: 'STRING', description: 'page | link | image | video | diagram | table | stats | bars | steps | text'}, title: {type: 'STRING'}, url: {type: 'STRING', description: 'for page, link, image, video'}, label: {type: 'STRING'},
      mermaid: {type: 'STRING', description: 'for diagram: Mermaid code'}, query: {type: 'STRING', description: 'for video: a YouTube search, when you have no link'}, columns: {type: 'ARRAY', items: {type: 'STRING'}}, rows: {type: 'ARRAY', items: {type: 'ARRAY', items: {type: 'STRING'}}},
      items: {type: 'ARRAY', description: 'stats: {label, value}; bars: {label, value}; steps: {text, done}', items: {type: 'OBJECT', properties: {label: {type: 'STRING'}, value: {type: 'STRING'}, text: {type: 'STRING'}, done: {type: 'BOOLEAN'}}}}, text: {type: 'STRING'}}, required: ['kind']}},
    {name: 'show_chat', description: "Put a chat's state, open questions, screenshots and links on his screen. Call it whenever you start talking about a chat.", parameters: {type: 'OBJECT', properties: {id: {type: 'STRING'}, about: {type: 'STRING', description: 'the open question you are on now, if any'}}, required: ['id']}},
    {name: 'open_chat', description: 'Show one chat on his screen.', parameters: {type: 'OBJECT', properties: {id: {type: 'STRING'}}, required: ['id']}},
    {name: 'show_his_rules', description: 'Put his own instructions to Claude on his screen.', parameters: {type: 'OBJECT', properties: {}}},
    {name: 'start_checkins', description: 'Time a guided exercise: you get a nudge once a minute for that many minutes, so you can ask for a fresh rating. 0 minutes stops it.', parameters: {type: 'OBJECT', properties: {minutes: {type: 'NUMBER'}, ask: {type: 'STRING', description: 'what to ask him at each nudge'}}, required: ['minutes']}},
    {name: 'end_call', description: 'End the call.', parameters: {type: 'OBJECT', properties: {}}},
  ]}, {googleSearch: {}}];

  function play(bytes, rate) {
    const n = bytes.length >> 1, view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const buf = ctx.createBuffer(1, n, rate), ch = buf.getChannelData(0);
    for (let i = 0; i < n; i++) ch[i] = view.getInt16(i * 2, true) / 32768;
    const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination); src.connect(played);
    playhead = Math.max(playhead, ctx.currentTime + 0.05); src.start(playhead); playhead += buf.duration;
    sources.push(src); mood('talking');
    src.onended = () => { sources = sources.filter(x => x !== src); if (!sources.length) { mood(on() ? 'listening' : ''); quietSince = Date.now() } };
  }
  const stopPlayback = () => { sources.forEach(s => { try { s.stop() } catch {} }); sources = []; playhead = 0 };

  // Claude's queue: each request goes where a typed message would, so the right chat or a thread in the right project does it
  let jobs = [];
  const OWN = '\n\n(Unwall decided this by itself; Kamal has not said yes to anything here. Do only what can be undone: nothing sent, posted, commented, paid, deleted, merged, pushed or put live. Whatever needs him, get it ready and stop there.)';
  async function handOver(text, chat, own, quiet) {
    if (text.split(/\s+/).length < 4) return {ok: false, error: 'Say what he wants in full.'};
    const desktop = /^local_/.test(chat || ''), title = chat ? deskById(chat)?.title || threads[chat]?.name || '' : '';
    if (desktop) await watch(chat, title);
    const r = await post('/api/one', {text: text + '\n\n(Said on a voice call. Answer first, in two or three plain sentences he can hear.)' + (own ? OWN : ''), ...(desktop ? {desktop: chat} : chat ? {quote: chat} : {})}).then(r => r.json()).catch(() => ({}));
    if (!r.id) { delete watching[chat]; return {ok: false, error: "It didn't reach Claude. Tell him, and try once more."} }
    jobs.push({re: r.id, text, desk: desktop ? chat : null, thread: desktop ? null : chat});
    record.sent.push({id: chat || 'claude', title: title || 'Asked Claude', text});
    if (!quiet) chat ? window.showChat?.(chat) : window.showVisual?.({kind: 'text', title: "Claude's on it", text});
    return {ok: true, started: true, note: "Claude is on it. Keep talking; the result arrives as a note."};
  }
  function result(job, text, from) {
    text = onScreen(text); if (!text) return;
    const id = job?.desk || job?.thread;
    if (isClient(id) || CLIENT.test(from || '')) { window.showVisual?.({kind: 'text', title: from || 'Client work', text}); text = '(client work: the answer is on his screen; tell him to read it there)' }
    if (job) job.result = text;
    fromClaude.push(`${from ? `From "${from}": ` : ''}${job ? `(he asked: ${job.text.slice(0, 160)}) ` : ''}${text.slice(0, 1500)}${id ? ` (to follow up: ask_claude with chat ${id})` : ''}`);
  }
  // blocks and links in Claude's words go on his screen; the rest is for saying
  function onScreen(text) {
    for (const m of text.matchAll(/```ui\s*\n([\s\S]*?)```/g)) { let b; try { b = JSON.parse(m[1]) } catch { continue }
      for (const x of [].concat(b)) { if (x.url) { if (linked.has(x.url)) continue; linked.add(x.url) } x.type === 'chat' ? window.showChat?.(x.id) : window.showVisual?.({...x, kind: x.type, src: x.src || x.url}) } }
    const words = text.replace(/```[\s\S]*?```/g, '').trim();
    for (const u of words.match(/https?:\/\/[^\s)\]>"']+/g) || []) if (!linked.has(u)) { linked.add(u); window.showVisual?.({kind: 'link', url: u, title: u.replace(/^https?:\/\//, ''), label: u.replace(/^https?:\/\//, '')}) }
    return words;
  }

  async function tool(fc) {
    const a = fc.args || {}, isChat = id => !!id && !!(deskById(id) || threads[id]), known = isChat(a.id);
    let response = {ok: true};
    if (fc.name === 'ask_claude') response = await handOver(String(a.request || '').trim(), isChat(a.chat) ? a.chat : null, a.own === true);
    else if (fc.name === 'claude_work') response = {work: jobs.map(j => ({request: j.text.slice(0, 200), state: j.result ? 'finished' : 'working', result: j.result?.slice(0, 600)}))};
    else if (fc.name === 'search_brain') response = await fetch('/api/one/brain?q=' + encodeURIComponent(a.query || '')).then(r => r.json()).catch(() => ({error: "couldn't reach the brain; use ask_claude"}));
    else if (fc.name === 'draw_diagram') response = window.drawDiagram?.(a) ? {ok: true} : {ok: false, error: 'no board here'};
    else if (fc.name === 'show_visual') response = window.showVisual ? await window.showVisual({...a, items: (a.items || []).map(x => x.value !== undefined && !isNaN(+x.value) ? {...x, value: +x.value} : x)}) : {ok: false, error: 'no screen here'};
    else if (fc.name === 'show_chat') response = (await window.showChat?.(a.id, a.about)) ? {ok: true, shown: isClient(a.id) ? '(client work: on his screen only)' : window.chatNote?.(a.id) || null} : {ok: false, error: 'unknown chat id'};
    else if (fc.name === 'read_chat') response = isClient(a.id) ? {error: 'client work: use ask_claude with this id'} : known ? {history: (await turnsOf(a.id, 30)).slice(-14000)} : {error: 'unknown chat id'};
    else if (fc.name === 'open_chat') { const x = queue().find(x => x.desk === a.id || x.thread === a.id); if (x) jump(x); else response = {ok: false, error: 'not found'} }
    else if (fc.name === 'show_his_rules') { const t = window.chatNote?.('rules')?.text; response = t ? await window.showVisual?.({kind: 'text', title: 'Your instructions to Claude', text: t}) || {ok: true} : {ok: false, error: 'not loaded; use ask_claude'} }
    else if (fc.name === 'start_checkins') { checkins.forEach(clearTimeout); const n = Math.min(Math.max(Math.round(+a.minutes) || 0, 0), 15)
      checkins = Array.from({length: n}, (_, i) => setTimeout(() => window.tellCall(`(Minute ${i + 1} of ${n} is up${i + 1 === n ? ', the last one' : ''}. ${a.ask || 'Ask him for his number now.'} Keep it to one or two short lines.)`), (i + 1) * 60000)); response = {ok: true, minutes: n} }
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
    const off = (text, ms = 6000) => { mic?.getTracks().forEach(t => t.stop()); mic = null; ctx?.close().catch(() => {}); $('me').classList.remove('ringing'); say(text, ms) };
    ctx = new (window.AudioContext || window.webkitAudioContext)({sampleRate: 48000});  // the echo canceller needs 48 kHz
    // the browser's own clean-up is off: it can't hear what we play on a Bluetooth speaker, and it dulls his voice when he talks over us
    try { mic = await navigator.mediaDevices.getUserMedia({audio: {echoCancellation: false, noiseSuppression: false, autoGainControl: false}}) }
    catch { return off('I need the microphone for a call.', 5000) }
    let r, st;
    try {
      [r, st] = await Promise.all([
        fetch('/api/one/voice', {method: 'POST'}).then(r => r.json()).catch(() => ({})),
        fetch('/api/one?after=999999999&d=0').then(r => r.json()).catch(() => ({})),
        window.loadNotes?.(), COACH ? null : loadDone(),
        fetch('/aec.wasm').then(r => r.arrayBuffer()).then(b => WebAssembly.compile(b)).then(async module => {
          await ctx.audioWorklet.addModule('/mic-worklet.js');
          node = new AudioWorkletNode(ctx, 'call-mic', {numberOfInputs: 2, processorOptions: {module}});
          played = ctx.createGain(); played.connect(node, 0, 1); ctx.createMediaStreamSource(mic).connect(node, 0, 0);
        }),
      ]);
    } catch (e) { console.error(e); return off("Couldn't start the call. Reload the page and try again.") }
    if (!r.token && !r.free) return off(r.error === 'no voice key yet' ? 'Voice calls need a Gemini key on Unwall first.' : "Couldn't start the call. Try again.");
    const changed = i => (deskById(i.id)?.active || threads[i.id]?.at || 0) > (done[i.id] || 0) || !done[i.id];
    const list = [...items().filter(changed), ...items().filter(i => !changed(i)).map(i => ({...i, what: '(already briefed on an earlier call; nothing new since) ' + i.what}))];
    told = new Set(list.map(i => i.id + '|' + verdict(i)?.say)); record = {at: Date.now(), sent: [], said: []}; timeNoted = Date.now(); watching = {}; jobs = [];
    // what Claude can settle without him starts now, so the call never has to bring it up
    const started = list.filter(i => verdict(i)?.kind === 'do' && changed(i) && Date.now() - i.at < 3 * 864e5).slice(0, 3);
    begin = () => started.forEach(i => handOver(verdict(i).do, i.id, true, true));  // once it has really spoken: a call that never connects starts nothing
    connect(r, COACH ? coachInstructions() : instructions(list, window.chatNote?.('today')?.text, st.settings?.goals, st.jorder?.order || [], started));
  }

  let handle = null, setupMsg = null, begin = null;
  function connect(r, sys) {
    // the free voice on the mini (voice/free-voice.py) first; Gemini only when the mini can't be reached
    ws = new WebSocket(r.free || 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained?access_token=' + encodeURIComponent(r.token));
    let ready = false;
    if (r.free) { const w = ws; setTimeout(() => { if (!ready && ws === w) { w.onclose = null; try { w.close() } catch {} ws = null; r.token ? connect({...r, free: null}, sys) : endCall(true) } }, 6000) }
    const resumed = !!handle;
    if (sys) setupMsg = {
      model: 'models/' + r.model,
      generationConfig: {responseModalities: ['AUDIO'], speechConfig: {voiceConfig: {prebuiltVoiceConfig: {voiceName: 'Aoede'}}}},
      systemInstruction: {parts: [{text: sys}]}, tools: COACH ? [{functionDeclarations: tools[0].functionDeclarations.filter(f => /^(ask_claude|start_checkins|end_call)$/.test(f.name))}] : tools,
      inputAudioTranscription: {}, outputAudioTranscription: {},
      // long enough that a breath mid-sentence doesn't send half a request to Claude
      realtimeInputConfig: {automaticActivityDetection: {endOfSpeechSensitivity: 'END_SENSITIVITY_LOW', silenceDurationMs: 900}},
      contextWindowCompression: {slidingWindow: {}},
    };
    ws.onopen = () => ws.send(JSON.stringify({setup: {...setupMsg, sessionResumption: handle ? {handle} : {}}}));
    ws.onmessage = async ev => {
      const m = JSON.parse(typeof ev.data === 'string' ? ev.data : await ev.data.text());
      if (m.setupComplete) { ready = true;
        $('me').classList.remove('ringing'); document.body.classList.add('oncall'); say('');
        if (!node.port.onmessage) node.port.onmessage = e => { if (ws?.readyState !== 1) return; const f = e.data; if (!sources.length && f.reduce((s, x) => s + x * x, 0) > 320 * 0.015 ** 2) voiceAt = Date.now(); const pcm = new Uint8Array(f.length * 2), v = new DataView(pcm.buffer);
          for (let i = 0; i < f.length; i++) v.setInt16(i * 2, Math.max(-1, Math.min(1, f[i])) * 32767 | 0, true);
          ws.send(JSON.stringify({realtimeInput: {audio: {mimeType: 'audio/pcm;rate=16000', data: b64(pcm)}}})) };
        tries = 0;
        if (!resumed && carryOn) { carryOn = false; ws.send(JSON.stringify({clientContent: {turns: [{role: 'user', parts: [{text: '(The line dropped for a moment and came back. Do not greet again: carry on exactly where you were.)'}]}], turnComplete: true}})) }
        else if (!resumed) ws.send(JSON.stringify({clientContent: {turns: [{role: 'user', parts: [{text: COACH ? '(Kamal just pressed Start for a workout. No greeting: say your first words from the note now.)' : walkedIn ? '(Kamal just walked into the Den. He has not looked at a screen or pressed anything. Greet him by name in one short warm line, then tell him the one thing that matters most right now and start on it.)' : '(Kamal just picked up. Greet him in one short line, then start on what matters most.)'}]}], turnComplete: true}}));
        clearInterval(timer); timer = setInterval(updates, 1000);
        if (!polling) fetch('/api/one?after=999999999&d=0').then(r => r.json()).then(r => { cursor = r.stream?.at(-1)?.id || (typeof last !== 'undefined' ? last : 0); pollClaude() }).catch(() => pollClaude());
        return;
      }
      if (m.sessionResumptionUpdate?.newHandle) handle = m.sessionResumptionUpdate.newHandle;
      if (m.goAway) return reconnect();
      if (m.toolCall) return (m.toolCall.functionCalls || []).forEach(fc => tool(fc));
      const sc = m.serverContent; if (!sc) return;
      for (const p of sc.modelTurn?.parts || []) if (p.inlineData?.data) play(unb64(p.inlineData.data), +(p.inlineData.mimeType.match(/rate=(\d+)/)?.[1] || 24000));
      if (sc.turnComplete) { followed = false; begin?.(); begin = null }
      for (const g of (sc.groundingMetadata?.groundingChunks || []).slice(0, 3)) if (g.web?.uri && !linked.has(g.web.title || g.web.uri)) { linked.add(g.web.title || g.web.uri); window.showVisual?.({kind: 'link', url: g.web.uri, label: g.web.title || 'Source'}) }
      if (sc.inputTranscription?.text) { heard += sc.inputTranscription.text; say(`<span class="hint">You:</span> ${esc(heard.slice(-160))}`); window.showLive?.('You', heard) }
      if (sc.outputTranscription?.text) { spoke += sc.outputTranscription.text; say(esc(spoke.slice(-200))); window.showLive?.('Unwall', spoke) }
      if (sc.interrupted) stopPlayback();
      if (sc.turnComplete || sc.interrupted) { follow(spoke); if (heard.trim()) record.said?.push({who: 'Kamal', text: heard.trim()}); if (spoke.trim()) record.said?.push({who: 'Unwall', text: spoke.trim(), cut: !!sc.interrupted}); heard = ''; spoke = '' }
      else if (spoke.length > 60 && !followed) { followed = follow(spoke) }
    };
    const mine = ws;
    ws.onclose = e => { if (ws !== mine) return;
      if (!ready && r.free) { if (!r.token) return endCall(true); ws = null; return connect({...r, free: null}, sys) }
      // Gemini's quota is used up: say so plainly instead of dropping the call silently
      if (/quota|credits|spending cap/i.test(e.reason || '')) { endCall(true); setTimeout(() => say(/spending cap/i.test(e.reason) ? "The voice has hit its monthly spending cap at Google, so I can't take calls until you raise it in AI Studio (Spend) or the month ends." : /credits/i.test(e.reason) ? "Gemini's prepaid credits for the voice ran out, so I can't take calls until they're topped up in AI Studio." : "Gemini's voice quota is used up for today, so I can't take calls. It comes back after 1:30 PM.", 15000), 600); return }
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
  window.callPick = id => { window.showChat?.(id); const t = deskById(id)?.title || threads[id]?.name || ''; window.tellCall(`(Kamal clicked the chat "${t}" [${id}] on his screen. Switch to it now: one line on where it stands and what you suggest.)`) };

  // Claude's background answers: its ui blocks pop up at once, its words wait for the next pause
  let checkins = [], cursor = 0, polling = null, fromClaude = [], linked = new Set(), watching = {}, timeNoted = 0;
  async function watch(id, title) { const n = ((await (await fetch('/api/one/desktop/' + encodeURIComponent(id))).json().catch(() => ({}))).turns || []).length; watching[id] = {n, title, last: ''} }
  async function pollClaude() {
    if (!ws) return;
    try {
      const r = await (await fetch(`/api/one?after=${cursor}&d=${typeof deskAt !== 'undefined' ? deskAt : 0}`)).json();
      for (const e of r.stream || []) { cursor = Math.max(cursor, e.id);
        const job = jobs.find(j => e.re ? j.re === e.re : e.thread && j.thread === e.thread);
        if (!job) continue;
        if (e.kind === 'ack') { job.thread = e.thread || null; if (e.desktop && !watching[e.desktop]) { job.desk = e.desktop; await watch(e.desktop, e.title) } }
        else if (e.kind === 'ask' || e.kind === 'cross') result(job, `Claude stopped with a question. If you can decide it, answer with ask_claude, own: true, and tell him what you picked; ask him only if it needs his yes or only he knows: ${e.text}`);
        else if (e.kind === 'claude' || e.kind === 'receipt') { if (job.desk) delete watching[job.desk]; result(job, e.text || '') } }
      for (const [id, w] of Object.entries(watching)) {
        const turns = (await (await fetch('/api/one/desktop/' + encodeURIComponent(id))).json().catch(() => ({}))).turns || [];
        const reply = turns.length > w.n && turns.at(-1).role !== 'user' ? turns.at(-1).text : '';
        // report once the reply has stopped growing and the chat is no longer working
        if (reply && reply === w.last && deskById(id)?.state !== 'working') { delete watching[id];
          result(jobs.findLast(j => j.desk === id && !j.result), reply, w.title) }
        else w.last = reply }
    } catch {}
    polling = setTimeout(pollClaude, Object.keys(watching).length ? 3000 : 1000);
  }
  // a reply that lands during the call is told at the next pause
  function updates() {
    if (!ws || sources.length || Date.now() - quietSince < 1500 || Date.now() - voiceAt < 2500 || heard) return;  // never start on him while he talks
    if (fromClaude.length) { const t = fromClaude.splice(0).join('\n\n'); record.said?.push({who: 'Claude', text: t});
      return ws.send(JSON.stringify({clientContent: {turns: [{role: 'user', parts: [{text: `(Note from Claude, who is working in the background. Tell Kamal the gist in a sentence or two; a question in it is yours to settle unless it needs his yes or only he knows (any link in it is already on his screen: say so, never read a link out), then carry on where you were:\n${t})`}]}], turnComplete: true}})) }
    if (Date.now() - quietSince < 3000) return;
    if (Date.now() - timeNoted > 15 * 60000) { timeNoted = Date.now(); return ws.send(JSON.stringify({clientContent: {turns: [{role: 'user', parts: [{text: `(Time note, don't reply to it: it is ${now()} now.)`}]}], turnComplete: false}})) }
    const fresh = items().filter(i => needsHim(i) && !told.has(i.id + '|' + verdict(i).say));
    if (!fresh.length) return;
    fresh.forEach(i => told.add(i.id + '|' + verdict(i).say));
    ws.send(JSON.stringify({clientContent: {turns: [{role: 'user', parts: [{text: `(Note for later, don't interrupt: these now need him. Mention them only when the current chat is finished.\n${fresh.map(line).join('\n')})`}]}], turnComplete: false}}));
  }

  function endCall(dropped) {
    walkedIn = false;
    if (!ws && !mic) return;
    const w = ws; ws = null; handle = null; clearInterval(timer); checkins.forEach(clearTimeout); checkins = []; clearTimeout(polling); polling = null; fromClaude = [];
    try { w?.close() } catch {}
    stopPlayback(); mic?.getTracks().forEach(t => t.stop()); mic = null;
    try { ctx?.close() } catch {}
    document.body.classList.remove('oncall'); $('me').classList.remove('ringing'); mood(''); window.hideShow?.();
    if (record.at) { fetch('/api/one/calls', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({...record, ended: Date.now()})}).catch(() => {}); record = {at: 0, sent: []} }
    say(dropped ? 'Call dropped. Tap me to call again.' : 'Bye. Tap me when you want to talk.', 4000);
  }
  window.startCall = startCall; window.endCall = () => endCall(false);
})();
