// Answers that talk in components: a thread puts ```ui {json}``` blocks in its reply and both pages draw them.
// A button or box inside one fires `unwall-say` with the words to send back to that thread.
(() => {
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
  const safeUrl = u => /^(https?:|data:image\/|data:video\/|\/)/i.test(String(u || '')) ? esc(u) : '';
  const say = (words, label) => `data-say="${esc(words)}"${label ? ` aria-label="${esc(label)}"` : ''}`;
  const num = v => typeof v === 'number' ? v.toLocaleString('en-IN') : esc(v);
  const cell = v => /^https?:\/\/\S+$/.test(String(v)) ? `<a href="${esc(v)}" target="_blank" rel="noopener">${esc(new URL(v).hostname.replace(/^www\./, ''))} ↗</a>` : num(v);

  const C = {
    table: b => `<div class="ui-table"><table><thead><tr>${(b.columns || []).map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${(b.rows || []).map(r => `<tr>${(Array.isArray(r) ? r : Object.values(r)).map(c => `<td>${cell(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`,
    stats: b => `<div class="ui-stats">${(b.items || []).map(i => `<div class="ui-stat"><b>${num(i.value)}</b><span>${esc(i.label)}</span>${i.note ? `<small>${esc(i.note)}</small>` : ''}</div>`).join('')}</div>`,
    bars: b => { const max = Math.max(...(b.items || []).map(i => +i.value || 0), 1);
      return `<div class="ui-bars">${(b.items || []).map(i => `<div class="ui-bar"><span class="l">${esc(i.label)}</span><span class="t"><i style="width:${Math.max(2, (+i.value || 0) / max * 100)}%"></i></span><span class="v">${num(i.value)}${esc(b.unit || '')}</span></div>`).join('')}</div>` },
    steps: b => `<ol class="ui-steps">${(b.items || []).map(i => `<li class="${i.done ? 'done' : ''}"><span class="ck">${i.done ? '✓' : ''}</span>${esc(i.text ?? i)}</li>`).join('')}</ol>`,
    choices: b => `<div class="ui-choices">${(b.options || []).map((o, i) => { o = typeof o === 'string' ? {label: o} : o;
      return `<button class="ui-btn${o.rec || (!i && b.options.length < 3) ? ' primary' : ''}" ${say(o.say || o.label)}${o.to ? ` data-to="${esc(o.to)}"` : ''}><b>${esc(o.label)}</b>${o.note ? `<small>${esc(o.note)}</small>` : ''}</button>` }).join('')}</div>`,
    input: b => `<form class="ui-input" data-prefix="${esc(b.say || (b.label ? b.label + ': ' : ''))}"><label>${esc(b.label || '')}<input name="v" placeholder="${esc(b.placeholder || '')}" value="${esc(b.value || '')}"></label><button class="ui-btn primary">${esc(b.button || 'Send')}</button></form>`,
    image: b => safeUrl(b.src) ? `<figure class="ui-media"><img src="${safeUrl(b.src)}" alt="${esc(b.alt || b.caption || 'Image')}" loading="lazy">${b.caption ? `<figcaption>${esc(b.caption)}</figcaption>` : ''}</figure>` : '',
    video: b => safeUrl(b.src) ? `<figure class="ui-media"><video src="${safeUrl(b.src)}" controls playsinline preload="metadata"></video>${b.caption ? `<figcaption>${esc(b.caption)}</figcaption>` : ''}</figure>` : '',
    link: b => safeUrl(b.url) ? `<a class="ui-link" href="${safeUrl(b.url)}" target="_blank" rel="noopener"><b>${esc(b.title || b.url)}</b>${b.note ? `<small>${esc(b.note)}</small>` : ''}<span>↗</span></a>` : '',
    // an outward action (message, post, payment) waits on this card: exactly what goes, to whom, with what
    confirm: b => `<div class="ui-confirm"><div class="k">${esc(b.action || 'Send')} → <b>${esc(b.to || '')}</b>${b.via ? ` · ${esc(b.via)}` : ''}</div>${b.attachment ? `<div class="att">${b.attachment.kind === 'video' && safeUrl(b.attachment.src) ? `<video src="${safeUrl(b.attachment.src)}" controls playsinline preload="metadata"></video>` : b.attachment.kind === 'image' && safeUrl(b.attachment.src) ? `<img src="${safeUrl(b.attachment.src)}" alt="Attachment">` : ''}<span>📎 ${esc(b.attachment.name || b.attachment.kind || 'file')}</span></div>` : ''}${b.text ? `<blockquote>${esc(b.text)}</blockquote>` : ''}<div class="ui-choices"><button class="ui-btn primary" ${say(b.yes || `Yes, ${(b.action || 'send').toLowerCase()} exactly this`)}>${esc(b.yesLabel || b.action || 'Send')}</button><button class="ui-btn" data-change="1">Change</button></div></div>`,
  };

  // a block that doesn't parse or draws nothing falls back to showing its text, never an empty card
  function block(json, md) {
    let b; try { b = JSON.parse(json) } catch { return md('```\n' + json + '```') }
    return (Array.isArray(b) ? b : [b]).map(x => { const inner = (C[x?.type] || (() => ''))(x || {});
      return inner ? `<div class="ui-block">${x.title ? `<div class="ui-title">${esc(x.title)}</div>` : ''}${inner}</div>` : '' }).join('') || md('```\n' + json + '```');
  }
  // markdown parts go through the page's own sanitizer; component parts are built here, escaped
  window.uiRender = (text, md) => String(text || '').split(/```ui\s*\n([\s\S]*?)```/).map((part, i) => i % 2 ? block(part, md) : (part.trim() ? md(part) : '')).join('');
  window.uiBlocks = text => [...String(text || '').matchAll(/```ui\s*\n([\s\S]*?)```/g)].map(m => block(m[1], () => '')).join('');
  window.uiStrip = text => String(text || '').replace(/```ui\s*\n[\s\S]*?```/g, '');

  document.addEventListener('click', e => {
    const b = e.target.closest('[data-say]');
    if (b) { e.preventDefault(); fire(b, b.dataset.say); return }
    const ch = e.target.closest('[data-change]');
    if (ch) { e.preventDefault(); document.dispatchEvent(new CustomEvent('unwall-change', {detail: {el: ch}})) }
  });
  document.addEventListener('submit', e => {
    const f = e.target.closest('.ui-input'); if (!f) return;
    e.preventDefault(); const v = f.v.value.trim(); if (v) fire(f, f.dataset.prefix + v);
  });
  function fire(el, words) {
    const box = el.closest('.ui-block');
    box?.querySelectorAll('button, input').forEach(x => x.disabled = true);
    el.classList?.add('ui-picked');
    box?.classList.add('ui-sent');
    document.dispatchEvent(new CustomEvent('unwall-say', {detail: {words, el, to: el.dataset?.to || null}}));
  }

  const css = `
.ui-block{margin:12px 0;animation:uiIn .35s cubic-bezier(.2,.8,.2,1) both}
.ui-block.ui-sent{opacity:.55}
.ui-block.ui-sent .ui-picked{opacity:1;outline:2px solid var(--accent,#c96442);outline-offset:2px}
@keyframes uiIn{from{opacity:0;transform:translateY(6px)}}
.ui-title{font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted,#888);margin:0 0 6px}
.ui-table{overflow-x:auto;border:1px solid var(--line,#ddd);border-radius:12px}
.ui-table table{border-collapse:collapse;width:100%;font-size:14px}
.ui-table th{text-align:left;font-weight:600;font-size:12px;color:var(--muted,#888);background:color-mix(in srgb,var(--line,#ddd) 35%,transparent)}
.ui-table th,.ui-table td{padding:8px 12px;border-bottom:1px solid var(--line,#ddd);vertical-align:top;min-width:70px}
.ui-table th{white-space:nowrap}
.ui-table tr:last-child td{border-bottom:0}
.ui-table td:not(:first-child){font-variant-numeric:tabular-nums}
.ui-table a{color:var(--accent,#c96442);text-decoration:none}
.ui-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:8px}
.ui-stat{border:1px solid var(--line,#ddd);border-radius:12px;padding:10px 12px;display:flex;flex-direction:column;background:var(--card,transparent)}
.ui-stat b{font-size:24px;line-height:1.1;font-variant-numeric:tabular-nums}
.ui-stat span{font-size:12px;color:var(--muted,#888)}
.ui-stat small{font-size:11px;color:var(--muted,#888)}
.ui-bars{display:flex;flex-direction:column;gap:6px}
.ui-bar{display:grid;grid-template-columns:minmax(60px,30%) 1fr minmax(4ch,auto);gap:8px;align-items:center;font-size:13px}
.ui-bar .t{height:10px;border-radius:5px;background:color-mix(in srgb,var(--line,#ddd) 60%,transparent);overflow:hidden}
.ui-bar .t i{display:block;height:100%;border-radius:5px;background:var(--accent,#c96442);transform-origin:left;animation:uiGrow .6s cubic-bezier(.2,.8,.2,1) both}
@keyframes uiGrow{from{transform:scaleX(0)}}
.ui-bar .v{font-variant-numeric:tabular-nums;text-align:right;color:var(--muted,#888)}
.ui-steps{list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:6px}
.ui-steps li{display:flex;gap:8px;align-items:center;font-size:14px}
.ui-steps .ck{width:18px;height:18px;border-radius:50%;border:1.5px solid var(--line,#ccc);display:grid;place-items:center;font-size:11px;flex:none}
.ui-steps li.done .ck{background:var(--accent,#c96442);border-color:var(--accent,#c96442);color:#fff}
.ui-steps li.done{color:var(--muted,#888)}
.ui-choices{display:flex;flex-wrap:wrap;gap:8px}
.ui-btn{font:inherit;font-size:14px;min-height:40px;padding:8px 14px;border-radius:12px;border:1px solid var(--line,#ccc);background:var(--card,transparent);color:inherit;cursor:pointer;display:flex;flex-direction:column;align-items:flex-start;text-align:left;transition:transform .12s,border-color .12s}
.ui-btn:hover:not(:disabled){border-color:var(--accent,#c96442);transform:translateY(-1px)}
.ui-btn.primary{background:var(--accent,#c96442);border-color:var(--accent,#c96442);color:#fff}
.ui-btn small{font-size:12px;opacity:.75;font-weight:400}
.ui-btn:disabled{cursor:default}
.ui-input label{display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--muted,#888);flex:1}
.ui-input{display:flex;gap:8px;align-items:flex-end}
.ui-input input{font:inherit;font-size:15px;color:var(--ink,inherit);background:var(--bg,transparent);border:1px solid var(--line,#ccc);border-radius:10px;padding:8px 10px;min-height:40px}
.ui-media{margin:0}
.ui-media img,.ui-media video{display:block;max-width:100%;max-height:360px;border-radius:12px;border:1px solid var(--line,#ddd)}
.ui-media figcaption{font-size:12px;color:var(--muted,#888);margin-top:4px}
.ui-link{display:flex;flex-direction:column;position:relative;border:1px solid var(--line,#ddd);border-radius:12px;padding:10px 32px 10px 12px;text-decoration:none;color:inherit}
.ui-link small{color:var(--muted,#888);font-size:12px}
.ui-link span{position:absolute;right:12px;top:10px;color:var(--accent,#c96442)}
.ui-confirm{border:1.5px solid var(--accent,#c96442);border-radius:14px;padding:12px;display:flex;flex-direction:column;gap:10px;background:color-mix(in srgb,var(--accent,#c96442) 6%,transparent)}
.ui-confirm .k{font-size:13px;color:var(--muted,#888)}
.ui-confirm .att{display:flex;flex-direction:column;gap:4px;font-size:13px}
.ui-confirm .att img,.ui-confirm .att video{max-width:100%;max-height:240px;border-radius:10px}
.ui-confirm blockquote{margin:0;padding:8px 12px;border-left:3px solid var(--accent,#c96442);white-space:pre-wrap;font-size:14px}
@media (prefers-reduced-motion:reduce){.ui-block,.ui-bar .t i{animation:none}}`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
})();
