// It rings: when something new needs Kamal and no call is on, a soft chime and a notification, batched so it isn't noise
(() => {
  navigator.serviceWorker?.register('/sw.js').catch(() => {});
  let known = null, lastRing = 0, actx = null, pending = [];
  const needs = () => queue().filter(x => x.kind === 'ask' || x.kind === 'cross' || (x.kind === 'desk' && ['asked', 'new'].includes(deskById(x.desk)?.state)) || x.kind === 'receipt');
  const label = x => x.kind === 'desk' ? deskById(x.desk)?.title : threads[x.thread]?.name;
  // a page may only make sound after a tap, so the first tap anywhere unlocks the chime and asks to notify
  addEventListener('pointerdown', () => {
    if (!actx) try { actx = new (window.AudioContext || window.webkitAudioContext)() } catch {}
    if (window.Notification?.permission === 'default') Notification.requestPermission().catch(() => {});
  }, {once: true});
  function chime() {
    if (!actx) return;
    const t = actx.currentTime;
    [[660, 0], [880, .18]].forEach(([f, d]) => { const o = actx.createOscillator(), g = actx.createGain(); o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0, t + d); g.gain.linearRampToValueAtTime(.12, t + d + .02); g.gain.exponentialRampToValueAtTime(.001, t + d + .5);
      o.connect(g).connect(actx.destination); o.start(t + d); o.stop(t + d + .55) });
  }
  async function ring() {
    if (!pending.length || window.callOn?.() || Date.now() - lastRing < 90e3) return;
    lastRing = Date.now();
    const names = [...new Set(pending.map(label).filter(Boolean))], n = names.length; pending = [];
    if (!n) return;
    chime();
    $('me').classList.add('waiting');
    say(`${n === 1 ? esc(names[0]) + ' needs you' : n + ' things need you'}.<br><span class="hint">Tap me and I'll talk you through</span>`, 15000);
    if (window.Notification?.permission === 'granted' && document.visibilityState !== 'visible') {
      const reg = await navigator.serviceWorker?.getRegistration().catch(() => null);
      const body = n === 1 ? `${names[0]} needs you` : `${names.slice(0, 3).join(', ')}${n > 3 ? '…' : ''}`, opt = {body, icon: '/icon.svg', tag: 'unwall', renotify: true};
      reg ? reg.showNotification(`Unwall: ${n} thing${n > 1 ? 's' : ''} for you`, opt) : new Notification('Unwall', opt);
    }
  }
  setInterval(() => {
    if (typeof queue !== 'function') return;
    const now = needs(), keys = new Set(now.map(x => keyOf(x) + x.at));
    if (known) pending.push(...now.filter(x => !known.has(keyOf(x) + x.at)));
    known = keys; ring();
  }, 5000);
})();
