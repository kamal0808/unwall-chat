// A real call with Gemini through a simulated loudspeaker: what the page plays comes back into its mic 250 ms late, and a
// scripted person talks. Nothing reaches Claude or the call records: those requests are answered here.
// Usage, on the mini: UNWALL_KEY in the env, PAGES=<folder of cf/public to test instead of the live one>, EXE=<chrome-headless-shell>,
//   node live-call-test.cjs   (needs clips/*.wav: story, cut, brain, work; with SCRIPT=decide: gostock, many, unwall, perfect)
const {chromium} = require(process.env.PLAYWRIGHT || '/Users/kamal/dev/ideato-local/node_modules/playwright'); const fs = require('fs'), path = require('path');
const LINES = ['gostock', 'many', 'unwall', 'perfect'], LIVE = 'https://unwall.kamalkhatwani69.workers.dev', B = process.env.PAGES ? 'http://127.0.0.1:8897' : LIVE, T = {'.js': 'text/javascript', '.wasm': 'application/wasm', '.html': 'text/html'};
// the pages under test come from the folder, everything else from the live box
if (process.env.PAGES) require('http').createServer(async (q, r) => { const n = new URL(q.url, B).pathname, f = path.join(process.env.PAGES, n === '/canvas' ? 'canvas.html' : n);
  if (!n.startsWith('/api/') && fs.existsSync(f)) return r.writeHead(200, {'content-type': T[path.extname(f)] || 'application/octet-stream'}).end(fs.readFileSync(f));
  const x = await fetch(LIVE + q.url, {method: q.method, headers: {authorization: q.headers.authorization || ''}}).catch(() => null);
  r.writeHead(x?.status || 502, {'content-type': x?.headers.get('content-type') || 'text/plain'}).end(x ? Buffer.from(await x.arrayBuffer()) : '') }).listen(8897, '127.0.0.1');
(async () => {
  const br = await chromium.launch({executablePath: process.env.EXE, args: ['--autoplay-policy=no-user-gesture-required']});
  const p = await (await br.newContext({permissions: ['microphone'], viewport: {width: 1440, height: 900}})).newPage();
  const t0 = Date.now(), at = () => (Date.now() - t0) / 1000, log = (...a) => console.log(at().toFixed(1) + 's', ...a);
  let spoke = '', heard = '', cutAt = 0, interrupted = 0, stray = 0, expect = false, work = [], reply = null, tools = [], said = [];
  p.on('pageerror', e => log('PAGE ERROR', e.message)); p.on('console', m => m.type() === 'error' && log('console:', m.text().slice(0, 200)));
  await p.route(B + '/api/**', async r => { const q = r.request(), u = new URL(q.url());
    if (q.method() === 'POST' && u.pathname === '/api/one') { const b = q.postDataJSON(); work.push(b); log('-> CLAUDE QUEUE:', JSON.stringify(b).slice(0, 300)); setTimeout(() => { reply = {id: 9e8, kind: 'claude', re: 77, text: 'The pull request list is ready. There are three open ones, and the oldest is from Friday.'} }, 9000); return r.fulfill({json: {ok: true, id: 77}, status: 202}) }
    if (q.method() === 'POST' && u.pathname !== '/api/one/voice') return r.fulfill({json: {ok: true}});
    if (u.pathname === '/api/one' && reply && +u.searchParams.get('after') < reply.id) { const x = reply, res = await r.fetch(), j = await res.json(); log('<- CLAUDE RESULT'); j.stream = [...(j.stream || []), x]; return r.fulfill({json: j}) }
    if (u.pathname === '/api/one/brain') { const s = Date.now(), res = await r.fetch({timeout: 20000}).catch(() => null); log('brain:', u.searchParams.get('q'), res?.status(), `${Date.now() - s} ms`, (await res?.text() || '').slice(0, 160)); return res ? r.fulfill({response: res}) : r.abort() }
    return r.continue() });
  p.on('websocket', ws => { if (!/googleapis|ts.net/.test(ws.url())) return; log('Gemini connected');
    ws.on('framesent', f => { const s = String(f.payload); if (/"toolResponse"/.test(s)) log('   answered tool', s.slice(0, 160)) });
    ws.on('framereceived', f => { let m; try { m = JSON.parse(f.payload.toString()) } catch { return }
      for (const c of m.toolCall?.functionCalls || []) { tools.push(c.name); log('   TOOL', c.name, JSON.stringify(c.args).slice(0, 200)) }
      const c = m.serverContent; if (!c) return;
      if (c.inputTranscription?.text) heard += c.inputTranscription.text;
      if (c.outputTranscription?.text) { if (!spoke) log('starts talking'); spoke += c.outputTranscription.text }
      if (c.interrupted) { interrupted++; if (!expect) stray++; log('STOPPED', cutAt ? `${(at() - cutAt).toFixed(1)}s after he began` : '') ; cutAt = 0 }
      if (c.turnComplete || c.interrupted) { if (heard.trim()) log('   heard:', heard.trim()); if (spoke.trim()) { log('   UNWALL:', spoke.trim()); said.push(spoke.trim()) } heard = spoke = '' } }) });
  await p.addInitScript(({key, clips}) => {
    localStorage.setItem('unwall-key', key);
    const WS = window.WebSocket; window.WebSocket = class extends WS { constructor(...a) { super(...a); if (/googleapis|ts.net/.test(a[0])) this.addEventListener('close', e => console.error('Gemini closed', e.code, e.reason)) } };
    const AC = window.AudioContext; window.AudioContext = class extends AC { constructor(...a) { super(...a); window.__c = this } };
    const con = AudioNode.prototype.connect;
    // keep what the page sends on from the mic, to hear any of its own voice left in it
    window.__sent = []; const AWN = window.AudioWorkletNode; window.AudioWorkletNode = class extends AWN { constructor(...a) { super(...a); if (a[1] !== 'call-mic') return; window.__node = this; this.port.addEventListener('message', e => window.__sent.push(e.data)) } };
    // and both of the canceller's inputs, untouched
    window.__raw = []; const REC = `registerProcessor('rec', class extends AudioWorkletProcessor { constructor() { super(); this.b = new Float32Array(10240); this.n = 0 } process([[m], [r]]) { for (let i = 0; i < 128; i++) { this.b[this.n++] = m ? m[i] : 0; this.b[this.n++] = r ? r[i] : 0 } if (this.n === 10240) { this.port.postMessage(this.b.slice()); this.n = 0 } return true } })`;
    const add = AudioWorklet.prototype.addModule; AudioWorklet.prototype.addModule = async function (u) { await add.call(this, u); await add.call(this, URL.createObjectURL(new Blob([REC], {type: 'text/javascript'}))); window.__rec = new AWN(window.__c, 'rec', {numberOfInputs: 2}); __rec.port.onmessage = e => __raw.push(e.data) };
    const room = c => { if (!c.__mic) { c.__mic = c.createMediaStreamDestination(); const d = c.createDelay(1), w = c.createWaveShaper(); d.delayTime.value = .25; w.curve = Float32Array.from({length: 1025}, (_, i) => Math.tanh((i - 512) / 256) / 2); con.call(d, w); con.call(w, c.__mic); c.__spk = d } return c };
    AudioNode.prototype.connect = function (to, ...r) { if (to instanceof AudioDestinationNode) { con.call(this, room(this.context).__spk) }
      if (window.__node && to === __node) con.call(this, __rec, 0, r[1] || 0); return con.call(this, to, ...r) };
    navigator.mediaDevices.getUserMedia = async () => room(window.__c).__mic.stream;
    window.__say = async k => { const c = window.__c, s = atob(clips[k]), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); const src = c.createBufferSource(); src.buffer = await c.decodeAudioData(u.buffer); con.call(src, room(c).__mic); src.start(); return src.buffer.duration };
  }, {key: process.env.UNWALL_KEY, clips: Object.fromEntries((process.env.SCRIPT === 'decide' ? LINES : ['story', 'cut', 'brain', 'work']).map(k => [k, fs.readFileSync(`clips/${k}.wav`).toString('base64')]))});
  const says = async (k, cuts) => { expect = true; cutAt = cuts ? at() : 0; log(`HE SAYS (${k})`); const d = await p.evaluate(k => __say(k), k); await p.waitForTimeout(d * 1000 + 1500); expect = false };
  await p.goto(B + '/canvas'); await p.waitForTimeout(6000);
  // BRIEF=<json of sorted chats>: use these instead of the box's own brief
  if (process.env.BRIEF) await p.evaluate(b => { const real = window.chatNote; window.chatNote = id => id === 'brief' ? {chats: b, three: ''} : real(id) }, JSON.parse(fs.readFileSync(process.env.BRIEF)));
  log('CALL'); await p.evaluate(() => startCall()); await p.waitForTimeout(16000);
  // SCRIPT=decide: Kamal's own lines from the call of 16 Dec, where it kept handing the question back
  if (process.env.SCRIPT === 'decide') {
    for (const k of LINES) { await says(k); await p.waitForTimeout(22000) }
    const asks = said.flatMap(t => t.match(/[^.!?]*\?/g) || []), back = asks.filter(q => /(what|which|where|how) (would|do|should|else)[^?]*(you|we|I) (like|want|prefer|focus|start|tackle|address|look|next)|focus on|look at next|shall we|should we (move|start|go|look|talk)|want me to (look|check|find|guide|tell|go)|would you (like|prefer)|highest priority|let me know/i.test(q));
    console.log(`${said.length} turns, ${asks.length} questions:`, asks, 'HANDED BACK TO HIM:', back, 'started by itself:', work.filter(w => /decided this by itself/.test(w.text)).length);
    await p.evaluate(() => endCall()); await br.close(); process.exit(back.length ? 1 : 0);
  }
  await says('story'); await p.waitForTimeout(13000); await says('cut', true); await p.waitForTimeout(8000);
  await says('brain'); await p.waitForTimeout(16000);
  await says('work'); await p.waitForTimeout(36000);
  const pcm = which => p.evaluate(which => { const __sent = window[which]; const n = __sent.reduce((a, f) => a + f.length, 0), i = new Int16Array(n); let k = 0; for (const f of __sent) for (const x of f) i[k++] = Math.max(-1, Math.min(1, x)) * 32767; let s = ''; const b = new Uint8Array(i.buffer); for (let j = 0; j < b.length; j += 32768) s += String.fromCharCode(...b.subarray(j, j + 32768)); return btoa(s) }, which);
  for (const w of ['__sent', '__raw']) fs.writeFileSync(w.slice(2) + '.s16', Buffer.from(await pcm(w), 'base64'));  // 16 kHz mono; 48 kHz mic + reference
  await p.screenshot({path: 'call.png'}); await p.evaluate(() => endCall()); await p.waitForTimeout(1000);
  const ok = {'never stopped by its own voice': stray === 0, 'stopped when he cut in': interrupted > stray, 'looked in the brain': tools.includes('search_brain'), 'handed work to Claude': work.length > 0, 'told him the result': /three|friday/i.test(said.at(-1) || '') || said.slice(-3).some(x => /three|friday/i.test(x))};
  console.log(ok); await br.close(); process.exit(Object.values(ok).every(Boolean) ? 0 : 1);
})();
