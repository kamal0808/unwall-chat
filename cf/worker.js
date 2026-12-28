// Unwall on Cloudflare (unwall-tasks#15): the page, the message stream, threads and settings live in one
// Durable Object; all Claude work happens in the relay on Kamal's Mac, which long-polls /api/relay/next.
import {DurableObject} from 'cloudflare:workers';

const json = (o, status = 200) => new Response(JSON.stringify(o), {status, headers: {'content-type': 'application/json', 'cache-control': 'no-store'}});

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    // live hearing on a call: a browser WebSocket can't send the key, so it brings a one-minute ticket signed with it
    if (url.pathname === '/api/one/listen' && req.headers.get('upgrade') === 'websocket') {
      const [ts, sig] = (url.searchParams.get('t') || '').split('.');
      if (!ts || Date.now() - Number(ts) > 60000 || sig !== await sign(env.UNWALL_KEY, ts)) return json({error: 'locked'}, 401);
      // Deepgram Flux: streaming speech-to-text that also says when he has finished his turn, so nothing waits on a silence timer
      if (!env.AI) return json({error: 'no live hearing on the backup box'}, 503);  // the page falls back to the browser's own
      return env.AI.run('@cf/deepgram/flux', {encoding: 'linear16', sample_rate: '16000', eot_threshold: '0.7', eager_eot_threshold: '0.4', eot_timeout_ms: '3000'}, {websocket: true});
    }
    // one key for the page and the relay; the page keeps it in localStorage
    if (req.headers.get('authorization') !== `Bearer ${env.UNWALL_KEY}`) return json({error: 'locked'}, 401);
    if (url.pathname === '/api/one/listen-ticket') { const ts = String(Date.now()); return json({t: `${ts}.${await sign(env.UNWALL_KEY, ts)}`}) }
    // chat media: the relay uploads images from transcripts, the page reads them back (R2)
    if (url.pathname === '/api/relay/media' && req.method === 'POST') {
      const name = url.searchParams.get('name') || '', ct = req.headers.get('content-type') || '';
      if (!/^[0-9a-f]{16,64}\.(png|jpg|gif|webp)$/.test(name) || !ct.startsWith('image/')) return json({error: 'bad media'}, 400);
      const b = await req.arrayBuffer();
      if (!b.byteLength || b.byteLength > 15e6) return json({error: 'empty or too big'}, 400);
      await env.MEDIA.put('m/' + name, b, {httpMetadata: {contentType: ct}});
      return json({ok: true});
    }
    const mm = url.pathname.match(/^\/api\/one\/media\/([0-9a-f]{16,64}\.(?:png|jpg|gif|webp))$/);
    if (mm && req.method === 'GET') {
      const o = await env.MEDIA.get('m/' + mm[1]);
      return o ? new Response(o.body, {headers: {'content-type': o.httpMetadata?.contentType || 'image/png', 'cache-control': 'private, max-age=31536000, immutable'}}) : json({error: 'not found'}, 404);
    }
    // a link's preview picture, fetched here so the board can draw it (pages can't read other sites' images)
    if (url.pathname === '/api/one/img' && req.method === 'GET') {
      let target; try { target = new URL(url.searchParams.get('url') || '') } catch { return json({error: 'bad url'}, 400) }
      if (target.protocol !== 'https:') return json({error: 'https only'}, 400);
      const r = await fetch(target.href, {signal: AbortSignal.timeout(6000), headers: {'user-agent': 'Mozilla/5.0 (compatible; UnwallPreview/1)'}}).catch(() => null);
      const ct = r?.headers.get('content-type') || '';
      if (!r?.ok || !ct.startsWith('image/') || Number(r.headers.get('content-length') || 0) > 6e6) return json({error: 'no image'}, 404);
      return new Response(r.body, {headers: {'content-type': ct, 'cache-control': 'private, max-age=86400'}});
    }
    // link preview: og:/twitter:/title tags of an https page, cached a day in R2
    if (url.pathname === '/api/one/preview' && req.method === 'GET') {
      let target;
      try { target = new URL(url.searchParams.get('url') || '') } catch { return json({error: 'bad url'}, 400) }
      if (target.protocol !== 'https:' || /^(localhost|127\.|10\.|192\.168\.|\[)/.test(target.hostname)) return json({error: 'https only'}, 400);
      const key = 'p/' + [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(target.href)))].map(x => x.toString(16).padStart(2, '0')).join('');
      const hit = await env.MEDIA.get(key);
      if (hit && Date.now() - hit.uploaded.getTime() < 864e5) return json(await hit.json());
      let html = '';
      try {
        const r = await fetch(target.href, {signal: AbortSignal.timeout(5000), headers: {'user-agent': 'Mozilla/5.0 (compatible; UnwallPreview/1)', accept: 'text/html'}, redirect: 'follow'});
        const rd = r.body.getReader(), dec = new TextDecoder();
        for (let n = 0; n < 1e6;) { const {done, value} = await rd.read(); if (done) break; n += value.length; html += dec.decode(value, {stream: true}); if (/<\/head>/i.test(html)) break }
        rd.cancel().catch(() => {});
      } catch { /* an unreachable page still gets a host-only preview */ }
      const meta = k => { const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${k}["'][^>]*>`, 'i')); const c = m && m[0].match(/content=["']([^"']*)["']/i); return c ? c[1].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>') : '' };
      const t = html.match(/<title[^>]*>([^<]*)<\/title>/i);
      let image = meta('og:image') || meta('twitter:image');
      try { image = image ? new URL(image, target).href : '' } catch { image = '' }
      const out = {title: (meta('og:title') || meta('twitter:title') || (t ? t[1].trim() : '')).slice(0, 200), description: (meta('og:description') || meta('twitter:description') || meta('description')).slice(0, 300), image, site: meta('og:site_name') || target.hostname};
      await env.MEDIA.put(key, JSON.stringify(out), {httpMetadata: {contentType: 'application/json'}});
      return json(out);
    }
    // voice from the canvas: the browser records, Workers AI (Whisper) writes it down, so it works in every browser
    if (url.pathname === '/api/one/hear' && req.method === 'POST') {
      if (!env.AI) return json({error: 'no hearing on the backup box'}, 503);
      const b = new Uint8Array(await req.arrayBuffer());
      if (!b.length || b.length > 10e6) return json({error: 'no audio or too long'}, 400);
      let bin = '';
      for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
      const r = await env.AI.run('@cf/openai/whisper-large-v3-turbo', {audio: btoa(bin), language: 'en', initial_prompt: (url.searchParams.get('hint') || '').slice(0, 600)});
      return json({text: (r.text || '').trim()});
    }
    // quick summaries for the relay's chat notes, on Gemini Flash: seconds instead of a minute of claude -p start-up
    if (url.pathname === '/api/relay/summarize' && req.method === 'POST') {
      if (!env.GEMINI_API_KEY) return json({error: 'no key'}, 503);
      const {prompt} = await req.json().catch(() => ({}));
      if (!prompt || prompt.length > 200000) return json({error: 'bad prompt'}, 400);
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent', {method: 'POST', headers: {'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY},
        body: JSON.stringify({contents: [{role: 'user', parts: [{text: prompt}]}], generationConfig: {temperature: 0.2, maxOutputTokens: 700}})});
      const j = await r.json().catch(() => ({}));
      const text = (j.candidates?.[0]?.content?.parts || []).map(x => x.text || '').join('');
      return text ? json({text}) : json({error: 'no answer', status: r.status}, 502);
    }
    // the brain's words, spoken: Gemini text-to-speech, 24 kHz PCM back to the page
    if (url.pathname === '/api/one/tts' && req.method === 'POST') {
      if (!env.GEMINI_API_KEY) return json({error: 'no key'}, 503);
      const {text} = await req.json().catch(() => ({}));
      if (!text || text.length > 3000) return json({error: 'bad text'}, 400);
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent', {method: 'POST', headers: {'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY},
        body: JSON.stringify({contents: [{parts: [{text: 'Say this warmly and naturally, like a friend on the phone: ' + text}]}], generationConfig: {responseModalities: ['AUDIO'], speechConfig: {voiceConfig: {prebuiltVoiceConfig: {voiceName: 'Aoede'}}}}})});
      const j = await r.json().catch(() => ({}));
      const part = j.candidates?.[0]?.content?.parts?.find(x => x.inlineData);
      return part ? json({data: part.inlineData.data, mime: part.inlineData.mimeType}) : json({error: 'no audio', status: r.status}, 502);
    }
    // a live voice call with the mascot: the browser talks to Gemini Live with a one-use token, never the key
    if (url.pathname === '/api/one/voice' && req.method === 'POST') {
      if (!env.GEMINI_API_KEY) return env.FREE_VOICE ? json({free: env.FREE_VOICE}) : json({error: 'no voice key yet'}, 503);
      const now = Date.now(), iso = ms => new Date(now + ms).toISOString();
      const r = await fetch('https://generativelanguage.googleapis.com/v1alpha/auth_tokens', {method: 'POST', headers: {'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY},
        body: JSON.stringify({uses: 1, expireTime: iso(30 * 60e3), newSessionExpireTime: iso(2 * 60e3)})});
      const t = await r.json().catch(() => ({}));
      return t.name ? json({token: t.name, model: env.GEMINI_LIVE_MODEL || 'gemini-3.8-live', free: env.FREE_VOICE || null}) : json({error: 'token failed', status: r.status}, 502);
    }
    // free voice for calls: Cloudflare's own text-to-speech, so calls don't need Gemini
    if (url.pathname === '/api/one/speak' && req.method === 'POST') {
      const {text, model, pcm} = await req.json().catch(() => ({}));
      if (!text || String(text).length > 2000) return json({error: 'bad text'}, 400);
      // the backup box on the mini has no Workers AI: its own voice (macOS say, mirror/say-server.py) speaks instead
      if (!env.AI) { const r = await fetch(env.LOCAL_TTS || 'http://127.0.0.1:8814/say', {method: 'POST', body: JSON.stringify({text})}).catch(() => null);
        return r?.ok ? new Response(r.body, {headers: {'content-type': 'audio/l16;rate=24000'}}) : json({error: 'no voice'}, 502) }
      // pcm: raw 24 kHz 16-bit audio, streamed, so the page starts playing the first bytes instead of waiting for the whole clip
      if (pcm) try {
        const out = await env.AI.run('@cf/deepgram/aura-2-en', {text: String(text), speaker: 'thalia', encoding: 'linear16', container: 'none', sample_rate: 24000}, {returnRawResponse: true});
        return new Response(out.body, {headers: {'content-type': 'audio/l16;rate=24000'}});
      } catch (e) { return json({error: String(e.message || e)}, 502) }
      const m = model || '@cf/deepgram/aura-2-en', t0 = Date.now();
      try {
        const out = await env.AI.run(m, m.includes('melotts') ? {prompt: String(text), lang: 'en'} : {text: String(text), speaker: 'thalia'}, {returnRawResponse: !m.includes('melotts')});
        if (out instanceof Response) return new Response(out.body, {headers: {'content-type': out.headers.get('content-type') || 'audio/mpeg', 'x-ms': String(Date.now() - t0)}});
        return json({audio: out.audio, ms: Date.now() - t0});
      } catch (e) { return json({error: String(e.message || e), model: m}, 502) }
    }
    // the first YouTube result for a search, so the call can play a video on the canvas
    if (url.pathname === '/api/one/yt' && req.method === 'GET') {
      const q = (url.searchParams.get('q') || '').slice(0, 200);
      if (!q) return json({error: 'no query'}, 400);
      const r = await fetch('https://www.youtube.com/results?search_query=' + encodeURIComponent(q), {headers: {'accept-language': 'en', 'user-agent': 'Mozilla/5.0'}}).catch(() => null);
      const id = r?.ok ? (await r.text()).match(/"videoId":"([\w-]{11})"/)?.[1] : null;
      return id ? json({id}) : json({error: 'none found'}, 404);
    }
    return env.BOX.get(env.BOX.idFromName(url.pathname === '/api/one/eyes' ? 'eyes' : 'kamal')).fetch(req);
  },
};

async function sign(key, msg) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(msg)))].map(x => x.toString(16).padStart(2, '0')).join('');
}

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
  push(item) {
    const it = {id: ++this.s.seq, at: Date.now(), ...item}; this.s.stream.push(it); this.s.stream = this.s.stream.slice(-500);
    if (it.kind === 'voice') { const r = this.listeners || []; this.listeners = []; queueMicrotask(() => r.forEach(f => f())) }
    return it;
  }
  wake() { const w = this.waiters; this.waiters = []; w.forEach(r => r(false)) }

  async fetch(req) {
    await this.ready;
    const url = new URL(req.url), p = url.pathname, s = this.s;
    const body = async () => req.method === 'POST' ? req.json().catch(() => ({})) : {};

    // a call's own feed: only the voice's words, held open until there are some, so a reply reaches the page the moment it's written
    if (p === '/api/one/voice-wait') {
      const after = Number(url.searchParams.get('after') || 0), now = () => s.stream.filter(x => x.id > after && x.kind === 'voice');
      if (!now().length) await new Promise(r => { (this.listeners ||= []).push(r); setTimeout(r, 20000) });
      return json({stream: now(), seq: s.seq});
    }
    // the page
    if (p === '/api/one' && req.method === 'GET') {
      const after = Number(url.searchParams.get('after') || 0);
      const threads = Object.fromEntries(Object.entries(s.threads).map(([k, t]) => [k, {...t, log: undefined}]));
      // Kamal's desktop Claude chats, published by the relay; sent only when they changed since the page last had them
      // the hook's word beats the relay's guess when it is newer than the chat's last activity it saw
      const live = c => { const h = (s.hs || {})[c.cli]; return h && h.at >= (c.active || 0) - 5000 ? {state: h.state, needs: h.state === 'asked' ? h.ask || c.needs : '', active: Math.max(c.active || 0, h.at)} : {} };
      const d = Number(url.searchParams.get('d') || 0) !== (s.deskAt || 0) ? {desk: ((await this.ctx.storage.get('desk')) || []).map(c => ({...c, ...live(c), last: undefined})), deskAt: s.deskAt || 0, jorder: s.jorder || {}} : {};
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
    // chat notes: the call's always-ready memory of each chat, written by the relay
    if (p === '/api/relay/note' && req.method === 'POST') {
      const {id, note} = await body();
      if (!/^[\w-]+$/.test(id || '') || !note || typeof note !== 'object') return json({error: 'bad note'}, 400);
      await this.ctx.storage.put('note:' + id, note); return json({ok: true});
    }
    // the Coach page and the Pad's camera page share the set and the count; kept in memory only, never a picture
    if (p === '/api/one/eyes' && req.method === 'POST') {
      const b = await body(), e = this.eyes ||= {move: '', id: 0, coachAt: 0, pad: null, padAt: 0}, now = Date.now();
      if (b.pad) { e.pad = {id: Number(b.pad.id) || 0, n: Number(b.pad.n) || 0, sees: !!b.pad.sees}; e.padAt = now }
      else { e.move = String(b.move || '').slice(0, 40); e.id = Number(b.id) || 0; e.coachAt = now }
      return json({move: e.move, id: e.id, coach: now - e.coachAt < 5000, pad: now - e.padAt < 5000 ? e.pad : null});
    }
    // call records: what each voice call sent where, so the next call picks up after it
    if (p === '/api/one/calls' && req.method === 'POST') {
      const {at, ended, sent, said} = await body();
      const calls = (await this.ctx.storage.get('calls')) || [];
      calls.push({at: Number(at) || Date.now(), ended: Number(ended) || Date.now(), sent: (Array.isArray(sent) ? sent : []).slice(0, 50).map(x => ({id: String(x.id || ''), title: String(x.title || '').slice(0, 120), text: String(x.text || '').slice(0, 4000)})), said: (Array.isArray(said) ? said : []).slice(-200).map(x => ({who: ['Kamal', 'Claude'].includes(x.who) ? x.who : 'Unwall', text: String(x.text || '').slice(0, 2000), cut: !!x.cut}))});
      await this.ctx.storage.put('calls', calls.slice(-50)); return json({ok: true});
    }
    if (p === '/api/one/calls' && req.method === 'GET') return json({calls: (await this.ctx.storage.get('calls')) || []});
    if (p === '/api/one/notes' && req.method === 'GET') {
      const all = await this.ctx.storage.list({prefix: 'note:'});
      return json({notes: Object.fromEntries([...all].map(([k, v]) => [k.slice(5), v]))});
    }
    // a Claude Code hook on the Air: the moment a chat starts, stops or waits for Kamal
    if (p === '/api/relay/status' && req.method === 'POST') {
      const {cli, state, ask} = await body();
      if (!/^[\w-]{8,64}$/.test(cli || '') || !['working', 'asked', 'new', 'quiet'].includes(state)) return json({error: 'bad status'}, 400);
      s.hs = Object.fromEntries(Object.entries({...(s.hs || {}), [cli]: {state, ask: String(ask || '').slice(0, 400), at: Date.now()}}).sort((a, b) => b[1].at - a[1].at).slice(0, 300));
      const c = ((await this.ctx.storage.get('desk')) || []).find(c => c.cli === cli);
      if (c) this.push({kind: 'status', desk: c.id, title: c.title, state, ask: s.hs[cli].ask});
      s.deskAt = Date.now(); await this.save(); return json({ok: true, known: !!c});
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
      return json({ok: true, id: you.id}, 202);
    }
    // a call looks something up in TOPC's brain: voice/brain.py on the mini holds a request open and answers it
    if (p === '/api/one/brain' && req.method === 'GET') {
      const q = (url.searchParams.get('q') || '').trim().slice(0, 300), re = crypto.randomUUID();
      if (!q) return json({error: 'no query'}, 400);
      const asked = this.asked ||= {};
      const text = await new Promise(r => { asked[re] = {q, r}; this.brainWaits?.(); setTimeout(() => r(null), 10000) });
      delete asked[re];
      return text === null ? json({error: "the brain didn't answer; use ask_claude"}) : json({found: text});
    }
    if (p === '/api/relay/brain-next' && req.method === 'POST') {
      const fresh = () => Object.entries(this.asked || {}).filter(([, j]) => !j.given);
      if (!fresh().length) await new Promise(r => { this.brainWaits = r; setTimeout(r, 25000) });
      return json({jobs: fresh().map(([re, j]) => { j.given = true; return {re, q: j.q} })});
    }
    if (p === '/api/relay/brain' && req.method === 'POST') { const {re, text} = await body(); this.asked?.[re]?.r(String(text || '')); return json({ok: true}) }
    // a spoken turn on a call: it goes straight to the Claude brain on the Air as Kamal's own message
    if (p === '/api/one/voice-turn' && req.method === 'POST') {
      const {text, fresh} = await body();
      if (typeof text !== 'string' || !text.trim() || text.length > 20000) return json({error: 'empty'}, 400);
      s.inbox.push({type: 'voice', re: 'v' + Date.now(), text: text.trim(), fresh: !!fresh});
      await this.save(); this.wake(); return json({ok: true}, 202);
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
