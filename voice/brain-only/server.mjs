// A voice call with no chat history: every turn starts from a cached summary of earlier calls plus the last few lines, and everything
// said goes into the brain, which is searched only for what the summary lacks (topc-social/unwall-tasks#66). Runs on the mini beside Basic Memory. node server.mjs, then open PORT through `tailscale serve`.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const PORT = +(process.env.PORT || 8815), BRAIN = process.env.BRAIN || 'unwall-call', DIR = path.join(os.homedir(), 'brains', BRAIN);
const UNWALL = 'https://unwall.kamalkhatwani69.workers.dev', KEY = fs.readFileSync(path.join(os.homedir(), '.config/unwall-key'), 'utf8').trim();
const LINES = 4;  // exchanges carried into a turn word for word
// the cache: one running summary of every exchange older than the last few lines; the brain stays the lasting store
const CACHE = path.join(os.homedir(), '.cache/unwall-brain-only', BRAIN + '.json');
// client work stays off Gemini, as on Unwall's own calls
const CLIENT = /gostock|stockup|qbd|quickbooks|peoplewiz|dashoz|apricot|timey|linktoany/i;

let sid, rpc = 0;
async function mcp(method, params, notify) {
  const r = await fetch('http://127.0.0.1:8765/mcp', {method: 'POST', signal: AbortSignal.timeout(8000),
    headers: {'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(sid ? {'mcp-session-id': sid} : {})},
    body: JSON.stringify({jsonrpc: '2.0', method, params, ...(notify ? {} : {id: ++rpc})})});
  if (!r.ok) throw Error(`brain ${r.status}`);
  if (method === 'initialize') sid = r.headers.get('mcp-session-id');
  const data = (await r.text()).split('\n').filter(l => l.startsWith('data:')).at(-1);
  return data && JSON.parse(data.slice(5));
}
async function connect() {
  sid = null;
  await mcp('initialize', {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 'unwall-brain-only', version: '1'}});
  await mcp('notifications/initialized', {}, true);
}
async function tool(name, args) {
  const go = async () => { const {result, error} = await mcp('tools/call', {name, arguments: args}); if (error) throw Error(error.message); return result };
  const r = await (sid ? go().catch(async () => { await connect(); return go() }) : connect().then(go));
  const text = r.content.map(c => c.text || '').join('\n');
  if (r.isError) throw Error(text);
  return text;
}

const said = () => fs.existsSync(DIR) ? fs.readdirSync(DIR).filter(f => f.endsWith('.md')).sort() : [];
const body = f => fs.readFileSync(path.join(DIR, f), 'utf8').replace(/^---[\s\S]*?\n---\n/, '').trim();

const cache = () => { try { return JSON.parse(fs.readFileSync(CACHE, 'utf8')) } catch { return {upTo: '', text: ''} } };
// exchanges after the summary's last one, at least the last few: a fold that hasn't finished leaves no gap
const recent = () => { const all = said(), {upTo} = cache(); return all.slice(Math.min(all.length - LINES, all.findIndex(f => f > upTo) >>> 0)) };

async function fold() {
  const c = cache(), old = said().slice(0, -LINES).filter(f => f > c.upTo);
  if (!old.length) return;
  const prompt = `You keep the running notes of Kamal's voice calls with Unwall, his assistant. These notes are all Unwall sees of earlier calls, so a fact left out is forgotten until someone searches for it.

Rewrite the notes with the new exchanges folded in. Keep every fact, decision, name, number, date, reason, plan and request Kamal gave, and anything Unwall promised. Drop greetings and small talk. When something changed, keep only the new version. One short line per topic, oldest topics first, at most 300 words. Write the notes only.

Notes so far:
${c.text || '(none yet)'}

New exchanges:
${old.map(body).join('\n\n')}`;
  const r = await fetch(UNWALL + '/api/relay/summarize', {method: 'POST', signal: AbortSignal.timeout(30000), headers: {'content-type': 'application/json', authorization: `Bearer ${KEY}`}, body: JSON.stringify({prompt})});
  const {text, error} = await r.json().catch(() => ({}));
  if (!text) throw Error(`summary: ${error || r.status}`);
  fs.mkdirSync(path.dirname(CACHE), {recursive: true});
  fs.writeFileSync(CACHE, JSON.stringify({upTo: old.at(-1), text: text.trim(), at: Date.now()}));
}
let folding = Promise.resolve();
const refold = () => folding = folding.then(fold).catch(e => console.error('fold', e.message));

async function search(q) {
  const find = (project, n) => tool('bm_search', {project, query: q, page_size: n, lines: 0, max_matches: 30}).catch(e => `(couldn't search: ${e.message})`);
  const [calls, topc] = await Promise.all([find(BRAIN, 6), find('topc', 3)]);
  // the facts sharing most words with the question, newest first among equals: notes list their oldest facts on top
  const words = q.toLowerCase().match(/\w{3,}/g) || [], score = l => words.filter(w => l.toLowerCase().includes(w)).length, date = l => (l.match(/20\d\d-\d\d-\d\d/g) || ['']).sort().at(-1);
  const facts = topc.split(/^- things\//m).slice(1).flatMap(note => { const [head, ...rest] = note.split('\n'), title = head.split('|').at(-1).trim();
    return rest.filter(l => /^\s*\d+: - \[/.test(l) && !l.includes('#replaced')).map(l => `${title}: ${l.replace(/^\s*\d+: - /, '').slice(0, 500)}`) })
    .filter(l => !CLIENT.test(l)).sort((a, b) => score(b) - score(a) || date(b).localeCompare(date(a))).slice(0, 14);
  // whole exchanges, so an answer comes with what it was answering
  const hits = [...new Set(calls.match(/\d{8}-\d{9}/g) || [])].map(id => id + '.md').filter(f => fs.existsSync(path.join(DIR, f))).sort().map(body);
  return `Said on calls:\n${hits.join('\n\n') || '(nothing)'}\n\nTOPC's notes:\n${facts.join('\n') || '(nothing)'}`;
}

async function save({kamal, unwall}) {
  const id = new Date().toISOString().replace(/[-:.Z]/g, '').replace('T', '-');
  const when = new Date().toLocaleString('en-IN', {timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short'});
  // a write that timed out is retried by tool(), and finds its own first try already saved
  await tool('bm_write', {project: BRAIN, identifier: `${id}.md`, title: id, content: `${when}\n${kamal ? `Kamal: ${kamal}\n` : ''}${unwall ? `Unwall: ${unwall}\n` : ''}`})
    .catch(e => { if (!e.message.startsWith('ALREADY_EXISTS')) throw e });
}

const routes = {
  'GET /lines': async () => ({summary: cache().text, lines: recent().map(body).join('\n\n')}),
  'GET /search': async u => ({found: await search((u.searchParams.get('q') || '').slice(0, 300))}),
  'POST /save': async (u, b) => { await save(b); refold(); return {ok: true} },
  'POST /token': async () => (await fetch(UNWALL + '/api/one/voice', {method: 'POST', headers: {authorization: `Bearer ${KEY}`}})).json(),
};
// not awaited: a slow brain must not keep the page from starting
tool('bm_project_list', {}).then(t => t.includes(`- ${BRAIN} `) || tool('bm_project_create', {name: BRAIN, path: DIR})).catch(e => console.error('brain', e.message));
http.createServer(async (q, r) => {
  const u = new URL(q.url, 'http://x'), send = (code, type, data) => r.writeHead(code, {'content-type': type, 'cache-control': 'no-store'}).end(data);
  if (u.pathname === '/') return send(200, 'text/html; charset=utf-8', fs.readFileSync(new URL('index.html', import.meta.url)));
  const route = routes[`${q.method} ${u.pathname}`];
  if (!route) return send(404, 'text/plain', 'not found');
  // another site open in his browser can't post here
  if (q.method === 'POST' && q.headers['content-type'] !== 'application/json') return send(415, 'text/plain', 'json only');
  const t = Date.now();
  try {
    let raw = ''; for await (const c of q) raw += c;
    const out = await route(u, raw ? JSON.parse(raw) : {});
    send(200, 'application/json', JSON.stringify({...out, ms: Date.now() - t}));
  } catch (e) { console.error(u.pathname, e.message); send(502, 'application/json', JSON.stringify({error: e.message})) }
}).listen(PORT, '127.0.0.1', () => { console.log(`brain-only call on ${PORT}, brain "${BRAIN}"`); refold() });
