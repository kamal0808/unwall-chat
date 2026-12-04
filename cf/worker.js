// Unwall on Cloudflare (unwall-tasks#15): the page, the message stream, threads and settings live in one
// Durable Object; all Claude work happens in the relay on Kamal's Mac, which long-polls /api/relay/next.
import {DurableObject} from 'cloudflare:workers';

const json = (o, status = 200) => new Response(JSON.stringify(o), {status, headers: {'content-type': 'application/json', 'cache-control': 'no-store'}});

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    // one key for the page and the relay; the page keeps it in localStorage
    if (req.headers.get('authorization') !== `Bearer ${env.UNWALL_KEY}`) return json({error: 'locked'}, 401);
    // voice from the canvas: the browser records, Workers AI (Whisper) writes it down, so it works in every browser
    if (url.pathname === '/api/one/hear' && req.method === 'POST') {
      const b = new Uint8Array(await req.arrayBuffer());
      if (!b.length || b.length > 10e6) return json({error: 'no audio or too long'}, 400);
      let bin = '';
      for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
      const r = await env.AI.run('@cf/openai/whisper-large-v3-turbo', {audio: btoa(bin), language: 'en', initial_prompt: (url.searchParams.get('hint') || '').slice(0, 600)});
      return json({text: (r.text || '').trim()});
    }
    // a live voice call with the mascot: the browser talks to Gemini Live with a one-use token, never the key
    if (url.pathname === '/api/one/voice' && req.method === 'POST') {
      if (!env.GEMINI_API_KEY) return json({error: 'no voice key yet'}, 503);
      const now = Date.now(), iso = ms => new Date(now + ms).toISOString();
      const r = await fetch('https://generativelanguage.googleapis.com/v1alpha/auth_tokens', {method: 'POST', headers: {'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY},
        body: JSON.stringify({uses: 1, expireTime: iso(30 * 60e3), newSessionExpireTime: iso(2 * 60e3)})});
      const t = await r.json().catch(() => ({}));
      return t.name ? json({token: t.name, model: env.GEMINI_LIVE_MODEL || 'gemini-3.8-live'}) : json({error: 'token failed', status: r.status}, 502);
    }
    return env.BOX.get(env.BOX.idFromName('kamal')).fetch(req);
  },
};

export class Box extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.waiters = [];   // relay requests held open until there is work
    this.seen = 0;       // last time the relay asked for work
    this.ready = ctx.blockConcurrencyWhile(async () => {
      this.s = (await ctx.storage.get('s')) || {settings: {main: 'Sonnet', threads: 'Sonnet'}, threads: {}, stream: [], seq: 0, inbox: []};
    });
  }
  save() { return this.ctx.storage.put('s', this.s) }
  push(item) { const it = {id: ++this.s.seq, at: Date.now(), ...item}; this.s.stream.push(it); this.s.stream = this.s.stream.slice(-500); return it }
  wake() { const w = this.waiters; this.waiters = []; w.forEach(r => r(false)) }

  async fetch(req) {
    await this.ready;
    const url = new URL(req.url), p = url.pathname, s = this.s;
    const body = async () => req.method === 'POST' ? req.json().catch(() => ({})) : {};

    // the page
    if (p === '/api/one' && req.method === 'GET') {
      const after = Number(url.searchParams.get('after') || 0);
      const threads = Object.fromEntries(Object.entries(s.threads).map(([k, t]) => [k, {...t, log: undefined}]));
      // Kamal's desktop Claude chats, published by the relay; sent only when they changed since the page last had them
      const d = Number(url.searchParams.get('d') || 0) !== (s.deskAt || 0) ? {desk: ((await this.ctx.storage.get('desk')) || []).map(c => ({...c, last: undefined})), deskAt: s.deskAt || 0, jorder: s.jorder || {}} : {};
      return json({stream: s.stream.filter(x => x.id > after), threads, settings: s.settings, airOnline: Date.now() - this.seen < 120000, usage: s.usage, seen: s.seenIds || [], dseen: s.dseen || {}, ...d});
    }
    const dm = p.match(/^\/api\/one\/desktop\/([\w-]+)$/);
    if (dm) return json({chat: ((await this.ctx.storage.get('desk')) || []).find(c => c.id === dm[1]) || null, turns: (await this.ctx.storage.get('dt:' + dm[1])) || []});
    if (p === '/api/relay/desktop-turns' && req.method === 'POST') {
      const {id, turns} = await body();
      if (!/^local_[\w-]+$/.test(id || '')) return json({error: 'bad id'}, 400);
      // one key per chat, kept under the 128 KB value limit
      let t = (Array.isArray(turns) ? turns : []).slice(-60).map(x => ({role: x.role === 'user' ? 'user' : 'claude', text: String(x.text || '').slice(-3000)}));
      while (t.length > 1 && JSON.stringify(t).length > 100000) t = t.slice(1);
      await this.ctx.storage.put('dt:' + id, t); return json({ok: true});
    }
    if (p === '/api/relay/desktop' && req.method === 'POST') {
      const {chats, order, aliases} = await body();
      s.jorder = {order: (Array.isArray(order) ? order : []).slice(0, 30), aliases: aliases && typeof aliases === 'object' ? aliases : {}};
      await this.ctx.storage.put('desk', (Array.isArray(chats) ? chats : []).slice(0, 150).map(c => ({...c, last: String(c.last || '').slice(-4000)})));
      s.deskAt = Date.now(); await this.save(); return json({ok: true});
    }
    if (p === '/api/one' && req.method === 'POST') {
      const {text, quote, revive, images, cross, desktop} = await body();
      const imgs = (Array.isArray(images) ? images : []).filter(i => typeof i === 'string' && i.startsWith('data:') && i.length < 1.8e6).slice(0, 4);
      if (typeof text !== 'string' || (!text.trim() && !imgs.length)) return json({error: 'empty message'}, 400);
      const desk = typeof desktop === 'string' && /^local_[\w-]+$/.test(desktop) ? desktop : null;
      const you = this.push({kind: 'you', text: text.trim(), images: imgs.length, ...(quote && s.threads[quote] ? {thread: quote} : {}), ...(desk ? {desktop: desk} : {})});
      for (const [i, d] of imgs.entries()) await this.ctx.storage.put(`img:${you.id}:${i}`, d);
      s.inbox.push({type: 'message', re: you.id, text: text.trim(), quote: quote || null, revive: revive?.cli ? revive : null, images: imgs.length, cross: ['allow', 'deny'].includes(cross) ? cross : null, desktop: desk});
      await this.save(); this.wake();
      return json({ok: true}, 202);
    }
    // cards Kamal has dealt with (read, answered, cleared) leave the "for you" strip
    if (p === '/api/one/seen' && req.method === 'POST') {
      const {ids, desktop} = await body();
      s.seenIds = [...new Set([...(s.seenIds || []), ...(ids || []).map(Number)])].slice(-1000);
      // a desktop chat counts as read up to the activity Kamal saw
      if (desktop && typeof desktop === 'object') s.dseen = Object.fromEntries(Object.entries({...(s.dseen || {}), ...desktop}).filter(([, v]) => Number(v)).slice(-300));
      await this.save(); return json({ok: true});
    }
    if (p === '/api/one/settings' && req.method === 'POST') {
      const b = await body();
      for (const k of ['main', 'threads']) if (['Haiku', 'Sonnet', 'Opus'].includes(b[k])) s.settings[k] = b[k];
      if (typeof b.goals === 'string') s.settings.goals = b.goals.slice(0, 4000);
      if (Array.isArray(b.permissions)) s.settings.permissions = b.permissions.filter(x => typeof x === 'string').slice(0, 100);
      await this.save(); return json(s.settings);
    }
    const m = p.match(/^\/api\/one\/thread\/(\w+)(\/close)?$/);
    if (m && s.threads[m[1]]) {
      const t = s.threads[m[1]];
      if (m[2]) { t.closed = true; this.push({kind: 'closed', thread: t.id}); await this.save(); return json({ok: true}) }
      return json({thread: {...t, log: undefined}, turns: t.log || []});
    }

    // the relay on Kamal's Mac
    if (p === '/api/relay/next') {
      this.seen = Date.now();
      // a job handed to a relay that never confirmed it (it restarted mid-request) goes back in line
      s.inflight ||= {};
      for (const [re, j] of Object.entries(s.inflight)) if (Date.now() - j.given > 20000) { delete s.inflight[re]; s.inbox.unshift(j) }
      if (!s.inbox.length) {
        const stale = await new Promise(r => { this.waiters.forEach(w => w(true)); this.waiters = [r]; setTimeout(() => r(false), 50000) });
        if (stale) return new Response(null, {status: 204});
      }
      this.seen = Date.now();
      const job = s.inbox.shift();
      if (!job) return new Response(null, {status: 204});
      s.inflight[job.re] = {...job, given: Date.now()};
      await this.save();
      // everything the relay needs to route and answer, without a second round trip
      const threads = Object.values(s.threads).map(t => ({...t, log: undefined}));
      const imgs = [];
      for (let i = 0; i < (job.images || 0); i++) { const d = await this.ctx.storage.get(`img:${job.re}:${i}`); if (d) imgs.push(d) }
      const desk = ((await this.ctx.storage.get('desk')) || []).map(c => ({...c, last: undefined}));
      return json({...job, imgs, settings: s.settings, threads, desk, recent: s.stream.slice(-12)});
    }
    if (p === '/api/relay/usage' && req.method === 'POST') {
      const {thread, tokens, cost} = await body();
      const day = new Date().toISOString().slice(0, 10); // shortcut: UTC day, not Kamal's local midnight
      const u = s.usage = s.usage?.day === day ? s.usage : {day, tokens: 0, cost: 0};
      u.tokens += tokens; u.cost += cost;
      const t = s.threads[thread];
      if (t) { t.tokens = (t.tokens || 0) + tokens; t.cost = (t.cost || 0) + cost }
      await this.save(); return json({ok: true});
    }
    // a "yes, always" answer becomes a standing permission every thread is given
    if (p === '/api/relay/permission' && req.method === 'POST') {
      const {text} = await body();
      const list = s.settings.permissions ||= [];
      if (text && !list.includes(text)) list.push(String(text).slice(0, 300));
      await this.save(); return json({ok: true});
    }
    if (p === '/api/relay/ack' && req.method === 'POST') {
      const {re} = await body(); delete (s.inflight ||= {})[re];
      await this.ctx.storage.delete([0, 1, 2, 3].map(i => `img:${re}:${i}`));
      await this.save(); return json({ok: true});
    }
    if (p === '/api/relay/event' && req.method === 'POST') {
      const e = await body();
      const it = this.push(e); await this.save(); return json({id: it.id});
    }
    if (p === '/api/relay/thread' && req.method === 'POST') {
      const {thread, log} = await body();
      if (!thread?.id) return json({error: 'no thread id'}, 400);
      const t = s.threads[thread.id] = {...(s.threads[thread.id] || {}), ...thread};
      if (log?.length) t.log = (t.log || []).concat(log).slice(-200);
      await this.save(); return json({ok: true});
    }
    return json({error: 'not found'}, 404);
  }
}
