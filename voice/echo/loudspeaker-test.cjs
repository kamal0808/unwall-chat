const {chromium} = require('/Users/kamal/dev/ideato-local/node_modules/playwright'); const fs = require('fs');
const b = f => fs.readFileSync(f).toString('base64');
(async () => {
  const br = await chromium.launch({executablePath: process.env.EXE, args: ['--autoplay-policy=no-user-gesture-required']});
  const p = await (await br.newContext({permissions: ['microphone'], locale: 'en-US'})).newPage();
  const t0 = Date.now(), log = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1) + 's', ...a);
  let started = 0, cancelled = 0, ended = 0;
  p.on('websocket', ws => {
    ws.on('framesent', f => { const s = String(f.payload); if (/"playback\.(started|ended|cancelled)"/.test(s)) { const m = JSON.parse(s); if (/started/.test(m.type)) started++; if (/ended/.test(m.type)) ended++; if (/cancelled/.test(m.type)) cancelled++; log(m.type, m.reason || '') } });
    ws.on('framereceived', f => { const s = String(f.payload); if (/"transcript.final"/.test(s)) { const m = JSON.parse(s); log('   ' + m.role + ':', m.content) } if (/client_occupied/.test(s)) log('OCCUPIED') });
  });
  await p.addInitScript(({ask, cut, LEVEL}) => {
    const AC = window.AudioContext; window.AudioContext = class extends AC { constructor(...a) { super(...a); window.__c = this } };
    const con = AudioNode.prototype.connect;
    const mix = c => { if (!c.__ms) { c.__ms = c.createMediaStreamDestination(); const d = c.createDelay(1); d.delayTime.value = .25; const g = c.createGain(); g.gain.value = +LEVEL; const w = c.createWaveShaper(); w.curve = Float32Array.from({length: 1025}, (_, i) => Math.tanh((i - 512) / 256) / 2); con.call(d, w); con.call(w, g); con.call(g, c.__ms); c.__echo = d } return c };
    AudioNode.prototype.connect = function (to, ...r) { if (to instanceof AudioDestinationNode) con.call(this, mix(this.context).__echo); return con.call(this, to, ...r) };
    navigator.mediaDevices.getUserMedia = async () => mix(window.__c).__ms.stream;
    window.__speak = async k => { const c = window.__c, s = atob(k === 'ask' ? ask : cut), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
      const src = c.createBufferSource(); src.buffer = await c.decodeAudioData(u.buffer); con.call(src, mix(c).__ms); src.start() };
  }, {ask: b('ask.wav'), cut: b('cut.wav'), LEVEL: process.env.LEVEL || .5});
  await p.goto('http://127.0.0.1:3101/?lang=en'); await p.waitForTimeout(2500);
  if (process.argv[2] === 'look') { console.log(await p.$$eval('button', x => x.map(b => (b.getAttribute('aria-label') || b.title || b.innerText)))); await p.screenshot({path: 'look.png'}); return br.close() }
  await p.getByRole('button', {name: new RegExp(process.argv[2], 'i')}).first().click(); await p.waitForTimeout(4000);
  log('HE ASKS'); await p.evaluate(() => __speak('ask'));
  await p.waitForTimeout(+process.env.WAIT || 22000);
  if (process.argv[3]) { log('HE TALKS OVER IT'); await p.evaluate(() => __speak('cut')); await p.waitForTimeout(14000) }
  log(`replies ${started}, finished ${ended}, cut off ${cancelled}`); await br.close();
})();
