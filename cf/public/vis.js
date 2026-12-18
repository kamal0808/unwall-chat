// While a call is on, the radial chats step back and the mascot pulls things up around itself: a chat's summary,
// screenshots, link previews, live pages (in the desktop app), diagrams, charts, tables. New ones come, old ones go.
// Uses canvas.html's globals (deskById, threads, queue, projOf, colour, esc, md, say, view, apply) and ui.js (uiRender).
(() => {
  const css = `
#vis { position: absolute; left: 0; top: 0; width: 0; height: 0; z-index: 5; pointer-events: none; }
#vis .slot { position: absolute; width: var(--w); max-height: var(--h); overflow: auto; pointer-events: auto; background: var(--card); border: 1px solid var(--line);
  border-radius: 18px; box-shadow: 0 18px 50px rgb(0 0 0 / .2); padding: 14px 16px; transition: opacity .45s, transform .55s cubic-bezier(.2,.8,.2,1);
  border-top: 4px solid var(--c, var(--accent)); }
#vis .slot.in { animation: visIn .55s cubic-bezier(.2,.8,.2,1) both; }
#vis .slot.out { opacity: 0; transform: scale(.85); }
#vis .slot.page { padding: 0; overflow: hidden; }
#vis .slot.page .bar { display: flex; gap: 8px; align-items: center; padding: 8px 12px; font-size: 13px; border-bottom: 1px solid var(--line); }
#vis .slot.page .bar a { margin-left: auto; color: var(--accent); }
#vis .slot.page .hole { height: calc(var(--h) - 40px); background: var(--bubble); }
#vis .k { font-size: 11px; color: var(--muted); text-transform: uppercase; letter-spacing: .08em; margin-bottom: 4px; }
#vis h3 { margin: 0 0 6px; font: 500 18px/1.3 Georgia, serif; }
#vis .stands { font: 500 16px/1.45 Georgia, serif; margin: 0 0 8px; }
#vis .q { padding: 8px 12px; border-radius: 10px; background: color-mix(in srgb, var(--warn) 14%, transparent); margin-top: 6px; font-size: 14px; cursor: pointer; }
#vis .q.now { outline: 2px solid var(--accent); }
#vis .logos { display: flex; gap: 8px; margin-bottom: 8px; } #vis .logos img { width: 32px; height: 32px; border-radius: 8px; background: #fff; padding: 3px; }
#vis .yt { width: 100%; aspect-ratio: 16 / 9; border: 0; border-radius: 10px; }
#screen2 { position: fixed; left: 16px; bottom: 16px; z-index: 12; display: none; pointer-events: auto; }
body.oncall #screen2 { display: inline-flex; }
#vis .shot { display: block; width: 100%; border-radius: 10px; cursor: zoom-in; }
#vis .lk { display: block; text-decoration: none; color: inherit; }
#vis .lk .im { height: 110px; border-radius: 10px; background: var(--bubble) center/cover; margin-bottom: 8px; }
#vis .lk b { display: block; font-size: 15px; } #vis .lk p { margin: 2px 0; font-size: 13px; color: var(--muted); } #vis .lk small { color: var(--accent); }
#vis .mermaid svg { max-width: 100%; height: auto; }
#vis .sent { border: 1.5px solid var(--ok); border-radius: 10px; padding: 8px 10px; font-size: 13px; margin-top: 8px; white-space: pre-wrap; }
#zoomimg { position: fixed; inset: 0; z-index: 20; background: rgb(0 0 0 / .8); display: grid; place-items: center; padding: 24px; cursor: zoom-out; }
#zoomimg img { max-width: 100%; max-height: 100%; border-radius: 12px; }
@keyframes visIn { from { opacity: 0; transform: scale(.6) translate(var(--fx), var(--fy)); } }
body.oncall #stage > .card, body.oncall #stage > .hub { opacity: .6; }
body.oncall #stage { transition: transform .8s cubic-bezier(.2,.8,.2,1); }
body.oncall #says { left: 50% !important; top: auto !important; bottom: 64px; transform: translateX(-50%); max-width: min(980px, 70vw); font: 400 19px/1.45 Georgia, serif; }`;
  document.head.appendChild(Object.assign(document.createElement('style'), {textContent: css}));
  // the visuals live on the canvas itself (inside #stage, around the mascot at 0,0), so they pan and zoom with the chats
  const box = document.createElement('div'); box.id = 'vis'; document.getElementById('stage').appendChild(box);
  // a second screen: a window he can drag to another monitor, mirroring every panel big
  const scr = document.createElement('button'); scr.id = 'screen2'; scr.className = 'btn'; scr.textContent = 'Open a second screen';
  scr.onclick = () => window.open('/screen.html', 'unwall-screen', 'width=1400,height=900'); document.body.appendChild(scr);

  // slots around the mascot: right side first (reading side), then left; sized from the screen, in canvas coordinates
  function slots() { return screenSlots().map(s => ({...s, x: s.x - innerWidth / 2, y: s.y - innerHeight / 2})) }
  function screenSlots() {
    const vw = innerWidth, vh = innerHeight, cx = vw / 2, cy = vh / 2, gap = 24, r = 90;
    if (vw < 900) return [{x: 12, y: 70, w: vw - 24, h: vh * .42}];
    const cols = vw > 1500 ? 2 : 1, w = Math.min(560, (vw / 2 - r - gap * (cols + 1)) / cols), h = (vh - 230) / 2 - gap / 2, out = [];
    for (let c = 0; c < cols; c++) for (const row of [0, 1]) out.push({x: cx + r + gap + c * (w + gap), y: 70 + row * (h + gap), w, h});
    for (let c = 0; c < cols; c++) for (const row of [0, 1]) out.push({x: cx - r - gap - (c + 1) * w - c * gap, y: 70 + row * (h + gap), w, h});
    return out;
  }
  // well-known services named on a card get their logo beside it, so a card reads at a glance
  const BRANDS = {digilocker: 'digilocker.gov.in', bitwarden: 'bitwarden.com', github: 'github.com', reddit: 'reddit.com', whatsapp: 'whatsapp.com', cloudflare: 'cloudflare.com',
    'aditya birla': 'adityabirlacapital.com', razorpay: 'razorpay.com', google: 'google.com', gmail: 'gmail.com', linkedin: 'linkedin.com', shopify: 'shopify.com', 'play store': 'play.google.com',
    'play console': 'play.google.com', aadhaar: 'uidai.gov.in', ideato: 'ideato.social', composio: 'composio.dev', vercel: 'vercel.com', supabase: 'supabase.com', youtube: 'youtube.com', instagram: 'instagram.com', x: 'x.com'};
  function logos(el) {
    const text = el.innerHTML.replace(/<[^>]+>/g, ' ').toLowerCase(), found = Object.entries(BRANDS).filter(([k]) => new RegExp(`\\b${k}\\b`).test(text)).slice(0, 5);
    if (!found.length) return;
    const row = document.createElement('div'); row.className = 'logos';
    row.innerHTML = found.map(([k, d]) => `<img src="https://www.google.com/s2/favicons?domain=${d}&sz=64" alt="${esc(k)}" title="${esc(k)}">`).join('');
    el.prepend(row);
  }
  const screenCh = 'BroadcastChannel' in window ? new BroadcastChannel('unwall-screen') : null;
  let shown = [];  // [{el, id, pageId}]
  function place(html, opt = {}) {
    const S = slots(), i = shown.length < S.length ? shown.length : 0;
    if (shown.length >= S.length) drop(shown[0]);
    const s = S[shown.length] || S[i], el = document.createElement('div');
    el.className = 'slot in' + (opt.page ? ' page' : '');
    el.style.cssText = `left:${s.x}px;top:${s.y}px;--w:${s.w}px;--h:${s.h}px;--fx:${-s.x - s.w / 2}px;--fy:${-s.y - s.h / 2}px` + (opt.colour ? `;--c:${opt.colour}` : '');
    el.innerHTML = html; logos(el); box.appendChild(el);
    screenCh?.postMessage({html: el.innerHTML, colour: opt.colour || ''});
    const it = {el, id: opt.id || null, pageId: null, url: opt.url || opt.page || null};
    shown.push(it); requestAnimationFrame(reflow);
    if (opt.page && window.unwallShell?.isShell) { it.pageId = 'p' + Math.random().toString(36).slice(2); requestAnimationFrame(() => { const r = el.querySelector('.hole').getBoundingClientRect(); window.unwallShell.open(it.pageId, opt.page, {x: r.left, y: r.top, width: r.width, height: r.height}) }) }
    return el;
  }
  function drop(it) {
    shown = shown.filter(x => x !== it);
    if (it.pageId) window.unwallShell?.close(it.pageId);
    it.el.classList.add('out'); setTimeout(() => { it.el.remove(); reflow() }, 500);
    // the rest slide up into the free slots
    const S = slots(); shown.forEach((x, k) => { const s = S[k]; Object.assign(x.el.style, {left: s.x + 'px', top: s.y + 'px'}); if (x.pageId) requestAnimationFrame(() => { const r = x.el.querySelector('.hole')?.getBoundingClientRect(); if (r) window.unwallShell.move(x.pageId, {x: r.left, y: r.top, width: r.width, height: r.height}) }) });
  }
  function clearAll() { [...shown].forEach(drop); screenCh?.postMessage({clear: true}) }

  // ---------- making room: on a call the chats move out past the visuals, and the canvas centres on the mascot at full size ----------
  let saved = null;
  // a chat card that sits under a visual slides out along its own line from the mascot until it clears it; the others stay put
  window.roomFor = (x, y) => {
    if (!saved || !shown.length || (!x && !y)) return null;
    const rs = shown.map(({el}) => ({l: el.offsetLeft - 115, r: el.offsetLeft + el.offsetWidth + 115, t: el.offsetTop - 55, b: el.offsetTop + el.offsetHeight + 55}));
    let k = 1;
    for (let pass = 0; pass < 4; pass++) for (const q of rs) {
      const px = x * k, py = y * k;
      if (px < q.l || px > q.r || py < q.t || py > q.b) continue;
      const tx = x ? (x > 0 ? q.r : q.l) / x : Infinity, ty = y ? (y > 0 ? q.b : q.t) / y : Infinity;
      k = Math.max(k, Math.min(tx, ty) * 1.01);
    }
    return k > 1 ? {x: x * k, y: y * k} : null;
  };
  const reflow = () => { if (saved && typeof draw === 'function') { draw(); setTimeout(draw, 700) } };
  function makeRoom(on) {
    if (on && !saved && typeof view !== 'undefined') { saved = {...view}; Object.assign(view, {s: 1, x: 0, y: 0, auto: false}); draw() }
    if (!on && saved) { Object.assign(view, saved); saved = null; draw() }
  }
  new MutationObserver(() => { const on = document.body.classList.contains('oncall'); makeRoom(on); if (!on) clearAll() }).observe(document.body, {attributes: true, attributeFilter: ['class']});

  // ---------- what can be shown ----------
  const host = u => { try { return new URL(u).hostname.replace(/^www\./, '') } catch { return u } };
  const previews = {}, blobs = {};
  const preview = url => previews[url] ||= fetch('/api/one/preview?url=' + encodeURIComponent(url)).then(r => r.json()).catch(() => null);
  async function src(url) { if (!/^\/api\/one\/media\//.test(url)) return url; if (blobs[url]) return blobs[url]; const r = await fetch(url); return r.ok ? blobs[url] = URL.createObjectURL(await r.blob()) : '' }
  let mermaidReady = null;
  const loadMermaid = () => mermaidReady ||= new Promise(ok => { const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/mermaid/10.9.1/mermaid.min.js'; s.onload = () => { mermaid.initialize({startOnLoad: false, theme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'default'}); ok() }; document.head.appendChild(s) });

  async function showVisual(v) {
    const t = v.title ? `<div class="k">${esc(v.title)}</div>` : '';
    switch (v.kind) {
      case 'page': {
        if (!/^https:\/\//.test(v.url || '')) return {ok: false, error: 'https url needed'};
        if (shown.some(x => x.url === v.url)) return {ok: true, note: 'already on his screen'};
        if (window.unwallShell?.isShell) { place(`<div class="bar">${esc(v.title || host(v.url))}<a href="${esc(v.url)}" target="_blank" rel="noopener">open ↗</a></div><div class="hole"></div>`, {page: v.url}); return {ok: true, live: true} }
      } // a plain browser can't embed most pages: fall through to a preview card
      case 'link': {
        if (shown.some(x => x.url === v.url)) return {ok: true, note: 'already on his screen'};
        const el = place(`${t}<a class="lk" href="${esc(v.url)}" target="_blank" rel="noopener"><div class="im"></div><b>${esc(v.label || host(v.url))}</b><p></p><small>${esc(host(v.url))} ↗</small></a>`, {url: v.url});
        const p = await preview(v.url); if (p) { if (p.image) el.querySelector('.im').style.backgroundImage = `url("${p.image.replace(/"/g, '%22')}")`; else el.querySelector('.im').remove(); if (p.title) el.querySelector('b').textContent = p.title; if (p.description) el.querySelector('p').textContent = p.description }
        return {ok: true};
      }
      case 'image': { const u = await src(v.src || v.url); if (!u) return {ok: false}; place(`${t}<img class="shot" src="${u}" alt="${esc(v.title || 'Image')}">`); return {ok: true} }
      case 'video': {
        let yt = (v.src || v.url || '').match(/(?:youtu\.be\/|v=|\/embed\/|\/shorts\/)([\w-]{11})/)?.[1];
        if (!yt && v.query) yt = (await fetch('/api/one/yt?q=' + encodeURIComponent(v.query)).then(r => r.json()).catch(() => ({}))).id;
        if (yt) { place(`${t}<iframe class="yt" src="https://www.youtube-nocookie.com/embed/${yt}?autoplay=1&mute=1&rel=0" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>`); return {ok: true, playing: yt} }
        if (v.query) return {ok: false, error: 'no video found for that search'}; if (!/^https:\/\//.test(v.src || v.url || '')) return {ok: false, error: 'https url needed'}; place(`${t}<video src="${esc(v.src || v.url)}" controls autoplay muted playsinline style="width:100%;border-radius:10px"></video>`); return {ok: true} }
      case 'diagram': case 'mermaid': {
        await loadMermaid();
        try { const {svg} = await mermaid.render('m' + Date.now(), v.mermaid || v.code || ''); place(`${t}<div class="mermaid">${svg}</div>`) } catch (e) { return {ok: false, error: 'mermaid: ' + String(e.message || e).slice(0, 200)} }
        return {ok: true};
      }
      case 'text': place(`${t}<p class="stands">${esc(v.text || '')}</p>`); return {ok: true};
      default: {  // table, stats, bars, steps, choices: the same components chat answers use
        const block = {...v, type: v.kind}; delete block.kind;
        const html = uiRender('```ui\n' + JSON.stringify(block) + '\n```', s => esc(s));
        if (!html.includes('ui-block')) return {ok: false, error: 'unknown kind'};
        place(html); return {ok: true};
      }
    }
  }

  // ---------- a chat: its summary, open questions, screenshots and links come out around the mascot ----------
  let notes = {}, cur = null;
  window.loadNotes = async () => { try { notes = (await (await fetch('/api/one/notes')).json()).notes || notes } catch {} };
  window.chatNote = id => notes[id];
  async function showChat(id, about) {
    const c = deskById(id), t = threads[id];
    if (!c && !t) return false;
    if (cur !== id) clearAll();
    cur = id;
    const n = notes[id] || {}, project = c ? (c.project || short(c.folder)) : short(t.folder);
    const stands = n.stands || (c ? c.summary : t.receipt) || '', open = n.open?.length ? n.open : [c ? c.needs : t.ask].filter(Boolean);
    if (!shown.some(x => x.id === 'sum:' + id))
      place(`<div class="k">${esc(project)}${c ? ' · Claude app' : ''}</div><h3>${esc(c ? c.title : t.name)}</h3>${stands ? `<p class="stands">${esc(stands)}</p>` : ''}${open.map(q => `<div class="q">${esc(q)}</div>`).join('')}`, {id: 'sum:' + id, colour: colour(project)});
    const media = n.media || [];
    for (const m of media.filter(m => m.kind === 'image').slice(0, 2)) await showVisual({kind: 'image', src: m.url, title: 'From the chat'});
    for (const m of media.filter(m => m.kind === 'link').slice(0, 2)) await showVisual({kind: window.unwallShell?.isShell ? 'page' : 'link', url: m.url, label: m.title});
    if (about) highlight(about);
    return true;
  }
  function highlight(text) {
    const w = new Set(String(text).toLowerCase().match(/[a-z0-9]{4,}/g) || []); let best = null, sc = 0;
    box.querySelectorAll('.q').forEach(d => { d.classList.remove('now'); const s = (d.textContent.toLowerCase().match(/[a-z0-9]{4,}/g) || []).filter(x => w.has(x)).length; if (s > sc) { sc = s; best = d } });
    best?.classList.add('now');
  }
  // boxes and arrows the voice draws while explaining become a Mermaid flowchart
  window.drawDiagram = spec => { const q = s => '"' + String(s || '').replace(/"/g, "'") + '"', nid = i => 'n' + String(i).replace(/\W/g, '');
    const code = 'flowchart LR\n' + (spec.nodes || []).map(n => `  ${nid(n.id)}[${q(n.label || n.id)}]`).join('\n') + '\n' + (spec.edges || []).map(e => `  ${nid(e.from)} -->${e.label ? '|' + q(e.label) + '|' : ''} ${nid(e.to)}`).join('\n');
    showVisual({kind: 'diagram', title: spec.title, mermaid: code}); return true };
  window.showChat = showChat; window.showVisual = showVisual; window.shownChat = () => cur;
  window.hideShow = () => { clearAll(); cur = null };
  window.showSent = (id, text) => { const s = shown.find(x => x.id === 'sum:' + id); s?.el.insertAdjacentHTML('beforeend', `<div class="sent">Sent: ${esc(text)}</div>`) };
  window.showLive = (who, text) => { if (who === 'You') say(`<span class="hint">You:</span> ${esc(text.slice(-160))}`); else say(esc(text.slice(-220))) };

  // his clicks steer the talk
  box.addEventListener('click', e => {
    const img = e.target.closest('.shot'); if (img) { const z = document.createElement('div'); z.id = 'zoomimg'; z.innerHTML = `<img src="${img.src}" alt="">`; z.onclick = () => z.remove(); document.body.appendChild(z); window.tellCall?.('(Kamal opened a picture on screen. Ask what he sees, or explain it.)') }
    const q = e.target.closest('.q'); if (q) { highlight(q.textContent); window.tellCall?.(`(Kamal clicked this open question; take it now: ${q.textContent})`) }
    const l = e.target.closest('.lk');
    if (l && window.unwallShell?.isShell) { e.preventDefault(); showVisual({kind: 'page', url: l.href, title: l.querySelector('b').textContent}) }  // in the app a link opens live, right here
    if (l) window.tellCall?.(`(Kamal opened the link "${l.querySelector('b').textContent}".)`);
  });
  addEventListener('resize', () => { const S = slots(); shown.forEach((x, k) => { const s = S[k]; if (s) { Object.assign(x.el.style, {left: s.x + 'px', top: s.y + 'px'}); x.el.style.setProperty('--w', s.w + 'px'); x.el.style.setProperty('--h', s.h + 'px') } }) });
  window.loadNotes(); setInterval(() => document.visibilityState === 'visible' && window.loadNotes(), 60000);
})();
