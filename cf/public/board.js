// Unwall Board: every chat lives on one Excalidraw canvas, grouped in project frames. On a call the mascot pans to the
// chat it is talking about and draws its state, open questions, screenshots, link cards and diagrams right there.
// Provides the globals call.js and ring.js use: queue, deskById, threads, projOf, keyOf, send, jump, say, mood, esc, $.
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const KEY = (() => { const m = location.hash.match(/key=([^&]+)/);
  try { if (m) { localStorage.setItem('unwall-key', m[1]); history.replaceState(null, '', location.pathname) } return localStorage.getItem('unwall-key') || '' } catch { return m?.[1] || '' } })();
const rawFetch = window.fetch.bind(window);
window.fetch = (u, o = {}) => rawFetch(u, typeof u === 'string' && u.startsWith('/api/') ? {...o, headers: {...(o.headers || {}), authorization: `Bearer ${KEY}`}} : o);
const post = (u, b) => fetch(u, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(b)});

let threads = {}, desk = [], jorder = {order: [], aliases: {}}, deskAt = -1, last = 0, all = [], notes = {};
const short = f => String(f || '').split('/').filter(Boolean).pop() || 'other';
const deskById = id => desk.find(c => c.id === id);
const projOf = x => x.kind === 'desk' ? (deskById(x.desk)?.project || short(deskById(x.desk)?.folder)) : short(threads[x.thread]?.folder);
const keyOf = x => x.kind === 'desk' ? 'd:' + x.desk : 't:' + x.thread;
const rankP = p => { const t = String(p).toLowerCase(), o = jorder.order || [], i = o.findIndex(k => t.includes(k) || (jorder.aliases?.[k] || []).some(w => t.includes(w))); return i < 0 ? o.length : i };
// what waits on him, most important first
function queue() {
  const out = [];
  for (const c of desk) if (['asked', 'new'].includes(c.state)) out.push({kind: 'desk', desk: c.id, at: c.active});
  for (const t of Object.values(threads)) if (!t.closed && (t.state === 'needs' || t.state === 'done')) out.push({kind: t.state === 'needs' ? 'ask' : 'receipt', thread: t.id, text: t.ask || t.receipt || '', at: parseInt(t.id, 16) || 0});
  return out.sort((a, b) => rankP(projOf(a)) - rankP(projOf(b)) || (a.kind === 'desk' && deskById(a.desk)?.state === 'asked' ? -1 : 0) || b.at - a.at);
}
let sayTimer;
function say(html, ms) { clearTimeout(sayTimer); $('says').innerHTML = html || ''; if (ms) sayTimer = setTimeout(() => { $('says').innerHTML = '' }, ms) }
const mood = m => ['talking', 'listening', 'thinking'].forEach(k => $('me').classList.toggle(k, m === k));
async function send(text, to) {
  const body = !to ? {text} : /^local_/.test(to) ? {text, desktop: to} : {text: `> (from Unwall's briefing)\n\n${text}`, quote: to};
  if (!window.callOn?.()) say(`${esc(text)}<span class="you">→ ${esc(to ? deskById(to)?.title || threads[to]?.name || 'chat' : 'Unwall')}</span>`, 5000);
  await post('/api/one', body);
}
const jump = x => showChat(x.kind === 'desk' ? x.desk : x.thread);

// ---------- the canvas ----------
const X = window.ExcalidrawLib, dark = matchMedia('(prefers-color-scheme: dark)').matches;
let api = null, cards = {}, lastSel = '', stageIds = [], cur = null, sigLast = '';
const hue = p => [...String(p)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 17);
const tint = (p, l) => `hsl(${hue(p)} 55% ${l}%)`;
const W = 330, H = 104, GAP = 18, COLS = 2, FW = COLS * W + (COLS + 1) * GAP;
const clip = (t, n) => (t = String(t || '').replace(/\s+/g, ' ').trim()).length > n ? t.slice(0, n - 1) + '…' : t;

function chatsByProject() {
  const by = {};
  for (const c of desk) (by[c.project || short(c.folder)] ||= []).push({id: c.id, title: c.title, status: c.needs || c.summary || '', state: c.state, at: c.active});
  for (const t of Object.values(threads)) if (!t.closed) (by[short(t.folder)] ||= []).push({id: t.id, title: t.name, status: t.ask || t.receipt || '', state: t.state === 'needs' ? 'asked' : t.state === 'done' ? 'quiet' : t.state, at: parseInt(t.id, 16) || 0});
  return Object.entries(by).sort((a, b) => rankP(a[0]) - rankP(b[0]) || b[1].length - a[1].length);
}
// project frames in rows of four, chats as cards inside; only these "u-" elements are rebuilt, his own drawings stay
function boardSkeleton() {
  const sk = [], perRow = 4;
  let col = 0, x = 0, y = 0, rowH = 0;
  for (const [p, chats] of chatsByProject()) {
    const kids = [];
    chats.sort((a, b) => (b.state === 'asked') - (a.state === 'asked') || b.at - a.at).slice(0, 24).forEach((c, i) => {
      const id = 'u-c-' + c.id.replace(/[^\w-]/g, '');
      cards[id] = c.id; kids.push(id);
      const hot = ['asked', 'new'].includes(c.state);
      sk.push({type: 'rectangle', id, x: x + GAP + (i % COLS) * (W + GAP), y: y + 40 + Math.floor(i / COLS) * (H + GAP), width: W, height: H,
        strokeColor: hot ? '#c96442' : tint(p, dark ? 60 : 40), backgroundColor: hot ? (dark ? '#3a2a22' : '#fbe9e1') : tint(p, dark ? 18 : 94), fillStyle: 'solid',
        strokeWidth: hot ? 2 : 1, roughness: 1, roundness: {type: 3},
        label: {text: `${clip(c.title, 44)}\n${clip(c.status, 90)}`, fontSize: 15, textAlign: 'left', verticalAlign: 'top', strokeColor: dark ? '#ece9e1' : '#1f1e1b'}});
    });
    const rows = Math.ceil(Math.min(chats.length, 24) / COLS), fh = 40 + rows * (H + GAP) + GAP;
    sk.push({type: 'frame', id: 'u-f-' + p.replace(/[^\w-]/g, ''), children: kids, name: `${p} · ${chats.length}`});
    rowH = Math.max(rowH, fh);
    if (++col === perRow) { col = 0; x = 0; y += rowH + 80; rowH = 0 } else x += FW + 80;
  }
  return sk;
}
function drawBoard() {
  if (!api) return;
  const sig = JSON.stringify(chatsByProject().map(([p, c]) => [p, c.map(x => [x.id, x.title, x.state, x.status.slice(0, 90)])]));
  if (sig === sigLast) return;
  sigLast = sig; cards = {};
  const mine = X.convertToExcalidrawElements(boardSkeleton(), {regenerateIds: false});
  const keep = api.getSceneElements().filter(e => !e.id.startsWith('u-c-') && !e.id.startsWith('u-f-') && !(e.containerId || '').startsWith('u-c-'));
  const first = !api.getSceneElements().length;
  api.updateScene({elements: [...keep, ...mine]});
  if (first) api.scrollToContent(mine, {fitToViewport: true, viewportZoomFactor: .9});
}

// ---------- the stage: what the call is talking about, drawn next to the chat ----------
async function dataURL(u) {
  const r = await fetch(u); if (!r.ok) return null;
  const b = await r.blob(); if (!b.type.startsWith('image/')) return null;
  return new Promise(ok => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = () => ok(null); f.readAsDataURL(b) });
}
const size = src => new Promise(ok => { const i = new Image(); i.onload = () => ok([i.naturalWidth, i.naturalHeight]); i.onerror = () => ok([400, 250]); i.src = src });
const previews = {};
async function preview(url) { if (!(url in previews)) previews[url] = fetch('/api/one/preview?url=' + encodeURIComponent(url)).then(r => r.json()).catch(() => null); return previews[url] }
async function image(url, w) {
  const src = /^\/api\/one\/media\//.test(url) ? await dataURL(url) : await dataURL('/api/one/img?url=' + encodeURIComponent(url));
  if (!src) return null;
  const id = 'f' + [...url].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(36);
  api.addFiles([{id, dataURL: src, mimeType: src.slice(5, src.indexOf(';')), created: Date.now()}]);
  const [nw, nh] = await size(src);
  return {fileId: id, width: w, height: Math.round(w * nh / Math.max(1, nw))};
}
function clearStage() { if (!api || !stageIds.length) return; const gone = new Set(stageIds); api.updateScene({elements: api.getSceneElements().filter(e => !gone.has(e.id) && !gone.has(e.containerId))}); stageIds = [] }
function addStage(sk, focus) {
  const els = X.convertToExcalidrawElements(sk, {regenerateIds: false}).map(e => sk.find(s => s.id === e.id)?.link ? {...e, link: sk.find(s => s.id === e.id).link} : e);
  stageIds.push(...els.map(e => e.id));
  api.updateScene({elements: [...api.getSceneElements(), ...els]});
  if (focus) requestAnimationFrame(() => api.scrollToContent(api.getSceneElements().filter(e => focus.includes(e.id) || focus === 'stage' && stageIds.includes(e.id) || focus.length === 1 && stageIds.includes(e.id)), {fitToViewport: true, viewportZoomFactor: .85, animate: true, duration: 700}));
  return els;
}
let showSeq = 0;
async function showChat(id, about) {
  if (!api) return false;
  const card = Object.keys(cards).find(k => cards[k] === id), c = deskById(id), t = threads[id];
  if (!card || (!c && !t)) return false;
  cur = id; const seq = ++showSeq;
  clearStage();
  const ce = api.getSceneElements().find(e => e.id === card), frame = api.getSceneElements().filter(e => e.type === 'frame');
  const right = Math.max(...frame.map(f => f.x + f.width), ce.x + W) + 160, top = ce.y - 40, n = notes[id] || {};
  const stands = n.stands || (c ? c.summary : t.receipt) || '', open = n.open?.length ? n.open : [c ? c.needs : t.ask].filter(Boolean);
  const media = n.media || [], imgs = media.filter(m => m.kind === 'image').slice(0, 6), links = media.filter(m => m.kind === 'link').slice(0, 6);
  let y = top;
  const head = `${c ? c.title : t.name}${stands ? '\n\n' + wrap(stands, 62) : ''}`, hl = head.split('\n').length;
  const sk = [{type: 'rectangle', id: 'u-s-title', x: right, y, width: 760, height: 34 * hl + 40, strokeColor: '#c96442', strokeWidth: 2, backgroundColor: dark ? '#2b2420' : '#fff8f3', fillStyle: 'solid', roundness: {type: 3},
    label: {text: head, fontSize: 22, textAlign: 'left', verticalAlign: 'top'}}];
  y += 34 * hl + 64;
  open.forEach((q, i) => { const lines = wrap(q, 60).split('\n').length;
    sk.push({type: 'rectangle', id: 'u-s-q' + i, x: right, y, width: 760, height: 30 * lines + 28, strokeColor: '#b7791f', backgroundColor: dark ? '#3a3220' : '#fdf3dc', fillStyle: 'solid', roundness: {type: 3}, label: {text: wrap(q, 60), fontSize: 20, textAlign: 'left'}});
    y += 30 * lines + 44 });
  // the chat being talked about glows on the board; the camera flies to it and its stage
  api.updateScene({elements: api.getSceneElements().map(e => e.id.startsWith('u-c-') ? {...e, strokeWidth: e.id === card ? 5 : (e.strokeColor === '#c96442' ? 2 : 1), version: e.version + 1, versionNonce: Math.random() * 1e9 | 0} : e)});
  addStage(sk, [card]);
  // pictures come in as they load, in a pin wall to the right of the words
  const colX = [right + 820, right + 1260, right + 1700], colY = [top, top, top];
  const pin = (h) => { const i = colY.indexOf(Math.min(...colY)); const at = [colX[i], colY[i]]; colY[i] += h + 24; return at };
  for (const m of imgs) {
    const im = await image(m.url, 420); if (seq !== showSeq) return true; if (!im) continue;
    const [px, py] = pin(im.height); addStage([{type: 'image', id: 'u-s-i' + im.fileId, x: px, y: py, ...im}], 'stage');
  }
  for (const l of links) {
    const p = await preview(l.url); if (seq !== showSeq) return true;
    const im = p?.image ? await image(p.image, 420) : null; if (seq !== showSeq) return true;
    const title = clip(p?.title || l.title || l.url, 80), h = (im?.height || 0) + 92, [px, py] = pin(h);
    const id = 'u-s-l' + [...l.url].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 3).toString(36);
    addStage([...(im ? [{type: 'image', id: id + 'i', x: px, y: py, ...im, link: l.url}] : []),
      {type: 'rectangle', id, x: px, y: py + (im?.height || 0), width: 420, height: 92, backgroundColor: dark ? '#262522' : '#ffffff', fillStyle: 'solid', strokeColor: '#888', roundness: {type: 3}, link: l.url,
        label: {text: `${wrap(title, 40)}\n↗ ${clip(new URL(l.url).hostname.replace(/^www\./, ''), 30)}`, fontSize: 16, textAlign: 'left', verticalAlign: 'top'}}]);
  }
  if (about) highlight(about);
  return true;
}
function wrap(t, n) { const out = []; let line = ''; for (const w of String(t).split(/\s+/)) { if ((line + ' ' + w).trim().length > n) { out.push(line); line = w } else line = (line + ' ' + w).trim() } if (line) out.push(line); return out.join('\n') }
function highlight(text) {
  const w = new Set(String(text).toLowerCase().match(/[a-z0-9]{4,}/g) || []);
  const qs = api.getSceneElements().filter(e => e.id.startsWith('u-s-q') && e.type === 'rectangle');
  let best = null, score = 0;
  for (const q of qs) { const t = api.getSceneElements().find(e => e.containerId === q.id)?.text || ''; const s = (t.toLowerCase().match(/[a-z0-9]{4,}/g) || []).filter(x => w.has(x)).length; if (s > score) { score = s; best = q } }
  if (!best) return;
  api.updateScene({elements: api.getSceneElements().map(e => e.id.startsWith('u-s-q') && e.type === 'rectangle' ? {...e, strokeColor: e.id === best.id ? '#c96442' : '#b7791f', strokeWidth: e.id === best.id ? 4 : 1, version: e.version + 1, versionNonce: Math.random() * 1e9 | 0} : e)});
}
// a diagram the voice draws while explaining: boxes and arrows below what's on stage
function drawDiagram(spec) {
  if (!api) return false;
  const nodes = (spec.nodes || []).slice(0, 14), edges = (spec.edges || []).slice(0, 24);
  const level = {}; nodes.forEach(n => level[n.id] = 0);
  for (let k = 0; k < nodes.length; k++) for (const e of edges) if (level[e.to] !== undefined && level[e.from] !== undefined) level[e.to] = Math.max(level[e.to], level[e.from] + 1);
  const st = api.getSceneElements().filter(e => stageIds.includes(e.id) && e.type !== 'arrow'), base = st.length ? {x: Math.min(...st.map(e => e.x)), y: Math.max(...st.map(e => e.y + e.height)) + 120} : {x: 0, y: -600};
  const per = {}, sk = [{type: 'text', id: 'u-s-dt' + Date.now(), x: base.x, y: base.y - 50, text: spec.title || 'Diagram', fontSize: 26, strokeColor: '#c96442'}];
  const nid = id => 'u-s-n' + String(id).replace(/[^\w-]/g, '');
  for (const n of nodes) { const l = level[n.id], i = (per[l] = (per[l] || 0) + 1) - 1;
    sk.push({type: 'rectangle', id: nid(n.id), x: base.x + l * 320, y: base.y + i * 130, width: 240, height: 90, backgroundColor: dark ? '#22303a' : '#e6f0f7', fillStyle: 'solid', roundness: {type: 3}, label: {text: wrap(n.label || n.id, 24), fontSize: 18}}) }
  for (const e of edges) if (level[e.from] !== undefined && level[e.to] !== undefined) sk.push({type: 'arrow', x: 0, y: 0, start: {id: nid(e.from)}, end: {id: nid(e.to)}, label: e.label ? {text: e.label, fontSize: 14} : undefined});
  const ids = sk.filter(s => s.id).map(s => s.id); addStage(sk, ids.length > 1 ? ids : null);
  return true;
}

// ---------- what call.js expects from the page ----------
window.showChat = showChat; window.drawDiagram = drawDiagram; window.shownChat = () => cur;
window.hideShow = () => {};  // the stage stays on the canvas after a call; he can scroll back to it
window.showSent = (id, text) => { const ce = api?.getSceneElements().find(e => e.id === 'u-s-title'); if (!ce || cur !== id) return;
  const st = api.getSceneElements().filter(e => stageIds.includes(e.id) && e.type !== 'arrow'); const y = Math.max(...st.filter(e => e.x < ce.x + 800).map(e => e.y + e.height)) + 30;
  addStage([{type: 'rectangle', id: 'u-s-sent' + Date.now(), x: ce.x, y, width: 760, height: 34 * wrap(text, 64).split('\n').length + 40, strokeColor: '#3f7d4e', backgroundColor: dark ? '#1f3324' : '#e8f4ea', fillStyle: 'solid', roundness: {type: 3}, label: {text: 'Sent: ' + wrap(text, 64), fontSize: 18, textAlign: 'left'}}]) };
let lastSaid = '';
window.showLive = (who, text) => { if (who !== 'You') lastSaid = text; say(esc(lastSaid.slice(-260)) + (who === 'You' && text ? `<span class="you">You: ${esc(text.slice(-160))}</span>` : '')) };
window.loadNotes = async () => { try { notes = (await (await fetch('/api/one/notes')).json()).notes || notes } catch {} };
window.chatNote = id => notes[id];

// ---------- data ----------
async function poll() {
  try {
    const r = await (await fetch(`/api/one?after=${last}&d=${deskAt}`)).json();
    if (r.error === 'locked' || !r.stream) return locked();
    threads = r.threads || threads; all.push(...r.stream); last = r.stream.at(-1)?.id || last;
    if (r.desk) { desk = r.desk; deskAt = r.deskAt; jorder = r.jorder || jorder }
    drawBoard();
    if (!window.callOn?.() && !$('says').innerHTML) { const n = queue().length; $('me').classList.toggle('waiting', n > 0); say(n ? `I've got ${n} things for you.<span class="hint"> Tap me and I'll talk you through them.</span>` : '<span class="hint">Tap me to talk</span>') }
  } catch {}
}
function locked() { if ($('locked')) return; const d = document.createElement('form'); d.id = 'locked'; d.innerHTML = '<div style="display:grid;gap:10px;width:min(420px,90vw)"><b>Unwall is locked</b><input id="keyIn" type="password" placeholder="Unwall key" style="font:inherit;padding:10px;border-radius:10px;border:1px solid #888"><button class="btn primary">Unlock</button></div>'; d.onsubmit = e => { e.preventDefault(); try { localStorage.setItem('unwall-key', $('keyIn').value.trim()) } catch {} location.reload() }; document.body.appendChild(d) }

// ---------- mount ----------
const root = ReactDOM.createRoot($('app'));
root.render(React.createElement(X.Excalidraw, {
  excalidrawAPI: a => { api = a; window.loadNotes().then(poll) },
  theme: dark ? 'dark' : 'light',
  initialData: {appState: {viewBackgroundColor: dark ? '#1f1e1c' : '#f6f4ee', currentItemFontFamily: 1}},
  UIOptions: {canvasActions: {loadScene: false, export: false, saveAsImage: true, toggleTheme: false}},
  validateEmbeddable: true,
  onChange: (els, st) => {
    const sel = Object.keys(st.selectedElementIds || {}); if (sel.length !== 1 || sel[0] === lastSel) { if (!sel.length) lastSel = ''; return }
    lastSel = sel[0];
    const el = els.find(e => e.id === sel[0]), host = el?.containerId || el?.id || '';
    if (cards[host]) return window.callOn?.() ? window.callPick?.(cards[host]) : showChat(cards[host]);
    if (host.startsWith('u-s-q')) { const t = els.find(e => e.containerId === host)?.text || ''; highlight(t); window.tellCall?.(`(Kamal clicked this open question; take it now: ${t.replace(/\n/g, ' ')})`) }
    if (el?.type === 'image' && el.id.startsWith('u-s-i')) { const f = api.getFiles()[el.fileId]; if (f) { const z = document.createElement('div'); z.id = 'zoomimg'; z.innerHTML = `<img src="${f.dataURL}" alt="">`; z.onclick = () => z.remove(); document.body.appendChild(z) } window.tellCall?.('(Kamal opened a screenshot on the board. Ask what he sees, or explain it.)') }
  },
}));
$('me').onclick = () => window.callOn?.() ? window.endCall() : window.startCall();
$('hangup').onclick = () => window.endCall();
$('type').onsubmit = e => { e.preventDefault(); const v = $('typeIn').value.trim(); if (!v) return; $('typeIn').value = ''; send(v, cur) };
addEventListener('keydown', e => { if (e.key === 'Escape' && window.callOn?.()) window.endCall() });
setInterval(() => { if (document.visibilityState === 'visible') poll() }, 3000);
setInterval(() => window.loadNotes(), 60000);
