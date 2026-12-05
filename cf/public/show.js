// The screen follows the talk: while the call is on a chat, its state, open decisions, screenshots and links sit
// beside the mascot. Uses canvas.html's globals (deskById, threads, queue, projOf, colour, esc, md, say).
(() => {
  const css = `
/* the call board: the mascot on the left, what it's talking about right beside it, filling a big screen */
#show { position: fixed; z-index: 6; left: calc(min(16vw, 260px) + 130px); right: max(3vw, 16px); top: 7vh; bottom: 11vh;
  background: var(--card); border: 1px solid var(--line); border-radius: 24px; box-shadow: 0 30px 80px rgb(0 0 0 / .22);
  display: grid; grid-template-rows: auto 1fr; overflow: hidden; opacity: 0; transform: translateX(-30px) scale(.97); pointer-events: none;
  transition: opacity .35s, transform .45s cubic-bezier(.2,.8,.2,1); }
#show.open { opacity: 1; transform: none; pointer-events: auto; }
body.oncall.showing #me { left: min(16vw, 260px) !important; top: 50% !important; width: 170px; height: 170px; margin: -85px 0 0 -85px; }
body.oncall.showing #world { opacity: .12; filter: blur(3px); pointer-events: none; }
body.oncall.showing #says { opacity: 0; pointer-events: none; }
#show header { padding: 22px 28px 18px; border-top: 6px solid var(--c, var(--accent)); border-bottom: 1px solid var(--line); display: grid; gap: 12px; }
#show .who { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; }
#show .who small { color: var(--muted); font-size: 13px; letter-spacing: .06em; text-transform: uppercase; }
#show .who h2 { margin: 0; font: 500 clamp(20px, 1.6vw, 28px)/1.2 Georgia, serif; }
#show .live { position: relative; font: 400 clamp(18px, 1.5vw, 26px)/1.45 Georgia, serif; min-height: 1.5em; }
#show .live::before { content: ""; position: absolute; left: -36px; top: 10px; border: 10px solid transparent; border-right-color: var(--c, var(--accent)); }
#show .live .you { display: block; font: 15px/1.4 system-ui, sans-serif; color: var(--muted); margin-top: 6px; }
#show .cols { display: grid; grid-template-columns: minmax(280px, 34%) 1fr; min-height: 0; }
#show .facts, #show .visuals { overflow-y: auto; padding: 22px 28px; display: flex; flex-direction: column; gap: 18px; min-width: 0; }
#show .facts { border-right: 1px solid var(--line); }
#show .stands { font: 500 clamp(17px, 1.25vw, 21px)/1.5 Georgia, serif; margin: 0; }
#show .open-q { display: flex; flex-direction: column; gap: 8px; }
#show .open-q div { cursor: pointer; padding: 10px 14px; border-radius: 12px; background: color-mix(in srgb, var(--warn) 12%, transparent); font-size: 15px; transition: background .3s, outline-color .3s; outline: 2px solid transparent; }
#show .open-q div.now { outline-color: var(--accent); background: color-mix(in srgb, var(--accent) 16%, transparent); font-weight: 500; }
#show .wall { columns: 280px; column-gap: 14px; }
#show .wall > * { break-inside: avoid; margin-bottom: 14px; display: block; }
#show .wall img { width: 100%; height: auto; border-radius: 14px; border: 1px solid var(--line); cursor: zoom-in; background: var(--bubble); transition: transform .15s, box-shadow .15s; }
#show .wall img:hover { transform: translateY(-2px); box-shadow: 0 10px 30px rgb(0 0 0 / .18); }
#show .lk { display: flex; flex-direction: column; text-decoration: none; color: inherit; border: 1px solid var(--line); border-radius: 14px; overflow: hidden; transition: border-color .15s, transform .15s; }
#show .lk:hover { border-color: var(--accent); transform: translateY(-2px); }
#show .lk .im { aspect-ratio: 1.91 / 1; background: var(--bubble) center/cover; display: grid; place-items: center; color: var(--muted); font: 500 22px Georgia, serif; }
#show .lk .tx { padding: 10px 12px; display: grid; gap: 2px; }
#show .lk b { font-size: 15px; line-height: 1.3; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
#show .lk p { margin: 0; font-size: 13px; color: var(--muted); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
#show .lk small { color: var(--muted); font-size: 12px; }
#show .sent { border: 1.5px solid var(--ok); border-radius: 12px; padding: 10px 12px; font-size: 14px; white-space: pre-wrap; }
#show .sent b { color: var(--ok); display: block; font-size: 12px; text-transform: uppercase; letter-spacing: .06em; margin-bottom: 4px; }
#show .k { font-size: 12px; color: var(--muted); text-transform: uppercase; letter-spacing: .08em; margin-bottom: 8px; }
#show .acts { display: flex; gap: 8px; flex-wrap: wrap; }
#show .empty { color: var(--muted); font-size: 15px; }
#zoomimg { position: fixed; inset: 0; z-index: 20; background: rgb(0 0 0 / .8); display: grid; place-items: center; padding: 24px; cursor: zoom-out; }
#zoomimg img { max-width: 100%; max-height: 100%; border-radius: 12px; }
#hoverpv { position: fixed; z-index: 25; width: 380px; background: var(--card); border: 1px solid var(--line); border-radius: 14px; box-shadow: 0 18px 50px rgb(0 0 0 / .25); overflow: hidden; pointer-events: none; }
#hoverpv .im { aspect-ratio: 1.91 / 1; background: var(--bubble) center/cover; }
#hoverpv .tx { padding: 10px 12px; display: grid; gap: 4px; font-size: 13px; }
#hoverpv b { font-size: 15px; } #hoverpv small { color: var(--muted); }
@media (max-width: 1100px) { #show { left: max(8px, env(safe-area-inset-left, 0px)); right: max(8px, env(safe-area-inset-right, 0px)); top: auto; bottom: 64px; height: 66vh; }
  #show .cols { grid-template-columns: 1fr; overflow-y: auto; } #show .facts { border-right: 0; overflow: visible; } #show .visuals { overflow: visible; } #show .live::before { display: none; }
  body.oncall.showing #me { left: 50% !important; top: 15% !important; width: 110px; height: 110px; margin: -55px 0 0 -55px; } }`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  const el = document.createElement('aside'); el.id = 'show'; el.setAttribute('aria-live', 'polite');
  el.innerHTML = '<header><div class="who"><small id="shProj"></small><h2 id="shTitle"></h2></div><div class="live" id="shLive"></div></header><div class="cols" id="shBody"></div>';
  document.body.appendChild(el);

  let notes = {}, cur = null, blobs = {}, previews = {};
  const sentTo = {};  // id -> briefs sent on this call
  async function loadNotes() { try { const r = await (await fetch('/api/one/notes')).json(); notes = r.notes || notes } catch {} }
  window.chatNote = id => notes[id];
  window.loadNotes = loadNotes;

  // images are behind the key, so they come in as blobs
  async function img(url) {
    if (!/^\/api\/one\/media\//.test(url)) return url;
    if (blobs[url]) return blobs[url];
    const r = await fetch(url); if (!r.ok) return '';
    return blobs[url] = URL.createObjectURL(await r.blob());
  }
  async function preview(url) {
    if (url in previews) return previews[url];
    previews[url] = null;
    try { previews[url] = await (await fetch('/api/one/preview?url=' + encodeURIComponent(url))).json() } catch {}
    return previews[url];
  }
  const host = u => { try { return new URL(u).hostname.replace(/^www\./, '') } catch { return u } };

  async function showChat(id, focusText) {
    const c = deskById(id), t = threads[id], n = notes[id] || {};
    if (!c && !t) return false;
    cur = id;
    const project = c ? (c.project || short(c.folder)) : short(t.folder);
    el.style.setProperty('--c', colour(project));
    $('shProj').textContent = `${project}${c ? ' · Claude app' : ' · Unwall thread'}`;
    $('shTitle').textContent = c ? c.title : t.name;
    const open = n.open?.length ? n.open : [c ? c.needs : t.ask].filter(Boolean);
    const stands = n.stands || (c ? c.summary : t.receipt) || '';
    const media = n.media || [], images = media.filter(m => m.kind === 'image'), links = media.filter(m => m.kind === 'link');
    $('shBody').innerHTML = '<div class="facts">' +
      (stands ? `<p class="stands">${esc(stands)}</p>` : '') +
      (open.length ? `<div><div class="k">Waiting on you</div><div class="open-q">${open.map(q => `<div>${esc(q)}</div>`).join('')}</div></div>` : '') +
      (sentTo[id] || []).map(s => `<div class="sent"><b>Sent to this chat</b>${esc(s)}</div>`).join('') +
      `<div class="acts">${c ? `<a class="btn" href="claude://claude.ai/epitaxy/${encodeURIComponent(id)}">Open in Claude</a>` : ''}<button class="btn" data-shread="${esc(id)}">Read the chat</button></div></div>` +
      '<div class="visuals">' +
      (images.length || links.length ? `<div class="wall" id="shMedia">${links.map(l => `<a class="lk" href="${esc(l.url)}" target="_blank" rel="noopener" data-url="${esc(l.url)}"><span class="im">${esc(host(l.url)[0] || '').toUpperCase()}</span><span class="tx"><b>${esc(l.title || host(l.url))}</b><p></p><small>${esc(host(l.url))}</small></span></a>`).join('')}</div>` : '') +
      (!images.length && !links.length ? '<p class="empty">No screenshots or links in this chat yet.</p>' : '') + '</div>';
    highlight(focusText);
    el.classList.add('open'); document.body.classList.add('showing');
    const mine = cur;
    [...new Map(images.map(m => [m.url, m])).values()].forEach(async m => { const u = await img(m.url), box = $('shMedia'); if (u && cur === mine && box && !box.querySelector(`[data-u="${CSS.escape(m.url)}"]`)) box.insertAdjacentHTML('afterbegin', `<img data-u="${esc(m.url)}" src="${u}" alt="${esc(m.title || 'Screenshot')}">`) });
    links.forEach(async l => { const p = await preview(l.url); if (cur !== mine || !p) return;
      const a = $('shMedia')?.querySelector(`[data-url="${CSS.escape(l.url)}"]`); if (!a) return;
      if (p.image) { const im = a.querySelector('.im'); im.style.backgroundImage = `url("${p.image.replace(/"/g, '%22')}")`; im.textContent = '' }
      if (p.title) a.querySelector('b').textContent = p.title;
      if (p.description) a.querySelector('p').textContent = p.description });
    return true;
  }
  function highlight(text) {
    if (!text) return;
    const w = new Set(String(text).toLowerCase().match(/[a-z0-9]{4,}/g) || []);
    let best = null, score = 0;
    $('shBody').querySelectorAll('.open-q div').forEach(d => { d.classList.remove('now'); const s = (d.textContent.toLowerCase().match(/[a-z0-9]{4,}/g) || []).filter(x => w.has(x)).length; if (s > score) { score = s; best = d } });
    best?.classList.add('now');
  }
  function hideShow() { el.classList.remove('open'); document.body.classList.remove('showing'); cur = null }
  window.showChat = showChat; window.hideShow = hideShow; window.shownChat = () => cur;
  window.showSent = (id, text) => { (sentTo[id] ||= []).push(text); if (cur === id) showChat(id) };
  let lastSaid = '';
  window.showLive = (who, text) => { if (who !== 'You') lastSaid = text;
    $('shLive').innerHTML = esc(lastSaid.slice(-260)) + (who === 'You' && text ? `<span class="you">You: ${esc(text.slice(-160))}</span>` : '') };

  // hover any outside link on the page for a preview of where it goes: its picture, title and summary
  let pv = null, pvFor = null;
  document.addEventListener('mouseover', async e => {
    const a = e.target.closest('a[href^="https://"]');
    if (!a || a.closest('#show .lk')) return;
    pvFor = a.href;
    const p = await preview(a.href); if (pvFor !== a.href || !p || (!p.title && !p.image)) return;
    pv?.remove(); pv = document.createElement('div'); pv.id = 'hoverpv';
    pv.innerHTML = (p.image ? `<div class="im" style="background-image:url('${p.image.replace(/'/g, '%27')}')"></div>` : '') + `<div class="tx"><b>${esc(p.title || host(a.href))}</b>${p.description ? `<span>${esc(p.description.slice(0, 200))}</span>` : ''}<small>${esc(host(a.href))}</small></div>`;
    document.body.appendChild(pv);
    const r = a.getBoundingClientRect(), w = 380, x = Math.min(innerWidth - w - 12, Math.max(12, r.left)), below = r.bottom + 8 + pv.offsetHeight < innerHeight;
    pv.style.left = x + 'px'; pv.style.top = (below ? r.bottom + 8 : r.top - 8 - pv.offsetHeight) + 'px';
  });
  document.addEventListener('mouseout', e => { if (e.target.closest('a[href^="https://"]')) { pvFor = null; pv?.remove(); pv = null } });

  el.addEventListener('click', e => {
    const tell = t => window.tellCall?.(t);
    const i = e.target.closest('#shMedia img'); if (i) { const z = document.createElement('div'); z.id = 'zoomimg'; z.innerHTML = `<img src="${i.src}" alt="">`; z.onclick = () => z.remove(); document.body.appendChild(z); tell(`(Kamal opened a screenshot from "${$('shTitle').textContent}". Ask what he sees, or explain it if you know.)`) }
    const q = e.target.closest('.open-q div'); if (q) { highlight(q.textContent); tell(`(Kamal clicked this open question; take it now: ${q.textContent})`) }
    const l = e.target.closest('#shMedia .lk'); if (l) tell(`(Kamal opened the link "${l.querySelector('b').textContent}" in a new tab.)`);
    const r = e.target.closest('[data-shread]'); if (r) { const id = r.dataset.shread, x = queue().find(x => x.desk === id || x.thread === id) || (deskById(id) ? {kind: 'desk', desk: id, at: Date.now()} : null); if (x) jump(x) }
  });
  loadNotes(); setInterval(() => { if (document.visibilityState === 'visible') loadNotes() }, 60000);
})();
