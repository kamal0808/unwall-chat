// The screen follows the talk: while the call is on a chat, its state, open decisions, screenshots and links sit
// beside the mascot. Uses canvas.html's globals (deskById, threads, queue, projOf, colour, esc, md, say).
(() => {
  const css = `
#show { position: fixed; top: 56px; right: max(12px, env(safe-area-inset-right, 0px)); bottom: 64px; width: min(560px, 46vw); z-index: 6;
  background: var(--card); border: 1px solid var(--line); border-radius: 20px; box-shadow: 0 24px 60px rgb(0 0 0 / .18);
  display: flex; flex-direction: column; overflow: hidden; transform: translateX(calc(100% + 24px)); transition: transform .45s cubic-bezier(.2,.8,.2,1); }
#show.open { transform: none; }
#show header { padding: 16px 18px 12px; border-bottom: 1px solid var(--line); border-top: 5px solid var(--c, var(--accent)); }
#show header small { color: var(--muted); font-size: 12px; letter-spacing: .06em; text-transform: uppercase; }
#show header h2 { margin: 4px 0 0; font: 500 21px/1.25 Georgia, serif; }
#show .body { overflow-y: auto; padding: 14px 18px 18px; display: flex; flex-direction: column; gap: 14px; }
#show .stands { font: 500 18px/1.45 Georgia, serif; margin: 0; }
#show .open-q { display: flex; flex-direction: column; gap: 6px; }
#show .open-q div { padding: 8px 12px; border-radius: 10px; background: color-mix(in srgb, var(--warn) 12%, transparent); font-size: 14px; transition: background .3s, outline-color .3s; outline: 2px solid transparent; }
#show .open-q div.now { outline-color: var(--accent); background: color-mix(in srgb, var(--accent) 14%, transparent); }
#show .media { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; }
#show .media img { width: 100%; height: 120px; object-fit: cover; object-position: top; border-radius: 10px; border: 1px solid var(--line); cursor: zoom-in; background: var(--bubble); }
#show .links { display: flex; flex-direction: column; gap: 8px; }
#show .lk { display: grid; grid-template-columns: 72px 1fr; gap: 10px; align-items: center; text-decoration: none; color: inherit; border: 1px solid var(--line); border-radius: 12px; padding: 8px; }
#show .lk:hover { border-color: var(--accent); }
#show .lk .im { width: 72px; height: 48px; border-radius: 8px; background: var(--bubble) center/cover; }
#show .lk b { display: block; font-size: 14px; line-height: 1.3; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#show .lk small { color: var(--muted); font-size: 12px; }
#show .sent { border: 1.5px solid var(--ok); border-radius: 12px; padding: 10px 12px; font-size: 14px; white-space: pre-wrap; }
#show .sent b { color: var(--ok); display: block; font-size: 12px; text-transform: uppercase; letter-spacing: .06em; margin-bottom: 4px; }
#show .k { font-size: 12px; color: var(--muted); text-transform: uppercase; letter-spacing: .08em; }
#show .acts { display: flex; gap: 8px; flex-wrap: wrap; }
#show .live { border-top: 1px solid var(--line); padding: 10px 18px; font-size: 14px; min-height: 44px; color: var(--muted); }
#show .live b { color: var(--ink); font-weight: 500; }
#zoomimg { position: fixed; inset: 0; z-index: 20; background: rgb(0 0 0 / .8); display: grid; place-items: center; padding: 24px; cursor: zoom-out; }
#zoomimg img { max-width: 100%; max-height: 100%; border-radius: 12px; }
body.oncall.showing #me { left: 30%; }
@media (max-width: 760px) { #show { top: auto; left: max(8px, env(safe-area-inset-left, 0px)); right: max(8px, env(safe-area-inset-right, 0px)); width: auto; height: 62vh; bottom: 64px; transform: translateY(calc(100% + 80px)); }
  body.oncall.showing #me { left: 50%; top: 18%; } }`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  const el = document.createElement('aside'); el.id = 'show'; el.setAttribute('aria-live', 'polite');
  el.innerHTML = '<header><small id="shProj"></small><h2 id="shTitle"></h2></header><div class="body" id="shBody"></div><div class="live" id="shLive"></div>';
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
    $('shBody').innerHTML =
      (stands ? `<p class="stands">${esc(stands)}</p>` : '') +
      (open.length ? `<div><div class="k">Waiting on you</div><div class="open-q">${open.map(q => `<div>${esc(q)}</div>`).join('')}</div></div>` : '') +
      (images.length ? `<div><div class="k">Screenshots and images</div><div class="media" id="shMedia"></div></div>` : '') +
      (links.length ? `<div><div class="k">Links</div><div class="links" id="shLinks">${links.map(l => `<a class="lk" href="${esc(l.url)}" target="_blank" rel="noopener" data-url="${esc(l.url)}"><span class="im"></span><span><b>${esc(l.title || host(l.url))}</b><small>${esc(host(l.url))}</small></span></a>`).join('')}</div></div>` : '') +
      (sentTo[id] || []).map(s => `<div class="sent"><b>Sent to this chat</b>${esc(s)}</div>`).join('') +
      `<div class="acts">${c ? `<a class="btn" href="claude://claude.ai/epitaxy/${encodeURIComponent(id)}">Open in Claude</a>` : ''}<button class="btn" data-shread="${esc(id)}">Read the chat</button></div>`;
    highlight(focusText);
    el.classList.add('open'); document.body.classList.add('showing');
    const mine = cur;
    images.forEach(async m => { const u = await img(m.url); if (u && cur === mine) $('shMedia')?.insertAdjacentHTML('beforeend', `<img src="${u}" alt="${esc(m.title || 'Screenshot')}">`) });
    links.forEach(async l => { const p = await preview(l.url); if (cur !== mine || !p) return;
      const a = $('shLinks')?.querySelector(`[data-url="${CSS.escape(l.url)}"]`); if (!a) return;
      if (p.image) a.querySelector('.im').style.backgroundImage = `url("${p.image.replace(/"/g, '%22')}")`;
      if (p.title && !l.title) a.querySelector('b').textContent = p.title });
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
  window.showChat = showChat; window.hideShow = hideShow;
  window.showSent = (id, text) => { (sentTo[id] ||= []).push(text); if (cur === id) showChat(id) };
  window.showLive = (who, text) => { $('shLive').innerHTML = text ? `<b>${who}:</b> ${esc(text.slice(-220))}` : '' };

  el.addEventListener('click', e => {
    const i = e.target.closest('#shMedia img'); if (i) { const z = document.createElement('div'); z.id = 'zoomimg'; z.innerHTML = `<img src="${i.src}" alt="">`; z.onclick = () => z.remove(); document.body.appendChild(z) }
    const r = e.target.closest('[data-shread]'); if (r) { const id = r.dataset.shread, x = queue().find(x => x.desk === id || x.thread === id) || (deskById(id) ? {kind: 'desk', desk: id, at: Date.now()} : null); if (x) jump(x) }
  });
  loadNotes(); setInterval(() => { if (document.visibilityState === 'visible') loadNotes() }, 60000);
})();
