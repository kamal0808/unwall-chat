// Two real calls with Gemini, with a page reload between them, against a throwaway brain. On the mini:
//   BRAIN=unwall-call-test PORT=8816 node server.mjs, then EXE=<chrome-headless-shell> CLIPS=<folder> node call-test.cjs
// CLIPS holds story.wav, filler1-4.wav, ask.wav, topc.wav (made with `say`; questions and statements only, never a yes).
const {chromium} = require(process.env.PLAYWRIGHT || '/Users/kamal/dev/ideato-local/node_modules/playwright'), fs = require('fs'), path = require('path');
const URL_ = 'http://localhost:8816/', clips = Object.fromEntries(['story', 'filler1', 'filler2', 'filler3', 'filler4', 'ask', 'topc'].map(k => [k, fs.readFileSync(path.join(process.env.CLIPS, k + '.wav')).toString('base64')]));
(async () => {
  const br = await chromium.launch({executablePath: process.env.EXE, args: ['--autoplay-policy=no-user-gesture-required']});
  const page = async () => {
    const p = await (await br.newContext()).newPage(); p.sessions = 0; p.audio = []; p.setups = [];
    p.on('pageerror', e => console.log('PAGE ERROR', e.message));
    p.on('websocket', w => { p.sessions++; w.on('framesent', f => String(f.payload).startsWith('{"setup"') && p.setups.push(JSON.parse(f.payload).setup.systemInstruction.parts[0].text));
      w.on('framereceived', f => String(f.payload).includes('inlineData') && p.audio.push(Date.now())) });
    await p.addInitScript(() => {
      const AC = AudioContext; window.AudioContext = class extends AC { constructor(...a) { super(...a); window.__c = this; this.__mic = this.createMediaStreamDestination() } };
      navigator.mediaDevices.getUserMedia = async () => __c.__mic.stream;
      window.__say = async d => { const u = Uint8Array.from(atob(d), c => c.charCodeAt(0)), s = __c.createBufferSource(); s.buffer = await __c.decodeAudioData(u.buffer); s.connect(__c.__mic); s.start(); return s.buffer.duration };
    });
    await p.goto(URL_); await p.click('#b'); await p.waitForTimeout(12000); return p;
  };
  const say = async (p, k) => { const d = await p.evaluate(d => __say(d), clips[k]); await p.waitForTimeout(d * 1000); const end = Date.now(); await p.waitForTimeout(14000);
    const first = p.audio.find(t => t > end); console.log(`${k}: voice ${first ? ((first - end) / 1000).toFixed(1) + ' s after he stopped' : 'never came'}`) };
  const text = p => p.locator('#log').innerText();
  const a = await page(); for (const k of ['story', 'filler1', 'filler2', 'filler3', 'filler4']) await say(a, k);
  await a.click('#b'); await a.waitForTimeout(2000); console.log('--- call 1,', a.sessions, 'sessions\n' + await text(a)); await a.close();
  const b = await page(), t0 = await text(b); await say(b, 'ask'); const t1 = await text(b); await say(b, 'topc'); await b.click('#b'); await b.waitForTimeout(1500);
  const t = await text(b); console.log('--- call 2,', b.sessions, 'sessions\n' + t);
  const asked = t1.slice(t1.lastIndexOf('You:')), [notes, lines] = b.setups[0].split('Your notes on earlier calls:')[1].split('oldest first:');
  const ok = {'a new session each turn': a.sessions >= 5, 'the story was in its notes': /mango|grandmother/i.test(notes), 'the story was not in the last lines': !/mango/i.test(lines),
    'it knew the colour and why': /orange/i.test(asked) && /mango|grandmother/i.test(asked), 'no search for what the notes had': !/looked up/.test(t1.slice(t0.length)), 'it searched for the TOPC question': /looked up/.test(t.slice(t1.length))};
  console.log(ok); await br.close(); process.exit(Object.values(ok).every(Boolean) ? 0 : 1);
})();
