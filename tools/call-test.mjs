// End-to-end call test against the live Unwall, the way the page does it: Flux hears a spoken clip, the turn goes to the
// voice brain, its first sentence comes back on the held-open feed, and the voice streams. Prints every wait.
// Usage: node tools/call-test.mjs "first thing to say" "second thing" ...   (macOS `say` makes the audio)
import fs from 'fs'; import {execFileSync} from 'child_process'; import os from 'os';
const KEY = fs.readFileSync(os.homedir() + '/.config/unwall/env', 'utf8').match(/^UNWALL_KEY="?([^"\n]+)/m)[1];
const B = 'https://unwall.kamalkhatwani69.workers.dev', H = {authorization: 'Bearer ' + KEY, 'content-type': 'application/json'};
const get = p => fetch(B + p, {headers: H}).then(r => r.json()), post = (p, b) => fetch(B + p, {method: 'POST', headers: H, body: JSON.stringify(b)});
const sleep = ms => new Promise(r => setTimeout(r, ms));
let cursor = (await get('/api/one?after=0&d=0')).stream?.at(-1)?.id || 0;
const box = await get('/api/one?after=999999999&d=-1');
const desk = (box.desk || []).filter(c => !c.archived).sort((a, b) => (b.active || 0) - (a.active || 0)).slice(0, 10);
const brief = `(Kamal just opened a call on the Unwall canvas. It is ${new Date().toLocaleString('en-IN', {timeZone: 'Asia/Kolkata'})} in India.\nHis project priority: ${(box.jorder?.order || []).join(', ')}\n\nWhat waits on him right now:\n${desk.map(c => `- [${c.id}] "${c.title}": ${c.summary || ''}${c.needs ? ' | open: ' + c.needs : ''}`).join('\n')}\n\nThe page already said hi. Open with one short line about him (the hour, what he's been in today), not a task. Then build the queue from what waits on him (real work only, his project priority first), show it as a queue block, and start driving the top item in the same reply.)`;

async function reply(t0, label) {
  let first = null, all = [];
  for (;;) {
    const r = await get(`/api/one/voice-wait?after=${cursor}`);
    for (const e of r.stream || []) { cursor = Math.max(cursor, e.id);
      if (e.done) { console.log(`  [${label}] done at ${((Date.now() - t0) / 1000).toFixed(2)}s`); return {first, all} }
      if (e.tool) { console.log(`  tool ${e.tool} at ${((Date.now() - t0) / 1000).toFixed(2)}s`); continue }
      const spoken = (e.text || '').replace(/```[\s\S]*?```/g, '').trim();
      if (/```ui/.test(e.text || '')) for (const m of e.text.matchAll(/```ui\s*([\s\S]*?)```/g)) console.log('  ui:', m[1].replace(/\s+/g, ' ').slice(0, 300));
      if (spoken && !/^\(?(noise|ok)\)?\.?$/i.test(spoken)) {
        all.push(spoken);
        if (!first) { first = Date.now(); const t1 = Date.now();
          const r = await fetch(B + '/api/one/speak', {method: 'POST', headers: H, body: JSON.stringify({text: spoken.split(/(?<=[.!?])\s/)[0], pcm: true})});
          await r.body.getReader().read();
          console.log(`  first sentence ${((first - t0) / 1000).toFixed(2)}s + first audio byte ${((Date.now() - t1) / 1000).toFixed(2)}s = HEARD AT ${((Date.now() - t0) / 1000).toFixed(2)}s`) }
        console.log('  says:', spoken);
      }
    }
  }
}

async function speak(phrase) {
  const f = os.tmpdir() + '/ct.wav'; execFileSync('say', ['-v', 'Samantha', '-o', f, '--data-format=LEI16@16000', phrase]);
  const b = fs.readFileSync(f), pcm = b.subarray(b.indexOf('data') + 8);
  const {t} = await get('/api/one/listen-ticket');
  const ws = new WebSocket(B.replace('https', 'wss') + '/api/one/listen?t=' + t);
  await new Promise(r => ws.onopen = r);
  let end = 0, text = '';
  const done = new Promise(r => ws.onmessage = e => { const m = JSON.parse(e.data);
    if (m.event === 'EagerEndOfTurn') console.log(`  (filler would play) ${((Date.now() - end) / 1000).toFixed(2)}s after he stopped`);
    if (m.event === 'EndOfTurn') { text += ' ' + m.transcript; r() } });
  for (let i = 0; i < 25; i++) { ws.send(new Int16Array(320)); await sleep(20) }
  for (let i = 0; i < pcm.length; i += 640) { ws.send(pcm.subarray(i, i + 640)); await sleep(19) }
  end = Date.now();
  const pad = setInterval(() => ws.readyState === 1 && ws.send(new Int16Array(320)), 20);
  await done; clearInterval(pad); ws.close();
  console.log(`\nKAMAL: ${phrase}\n  heard "${text.trim()}" ${((Date.now() - end) / 1000).toFixed(2)}s after he stopped`);
  const t0 = Date.now(); await post('/api/one/voice-turn', {text: text.trim()});
  const r = await reply(end, 'turn');
}

console.log('CALL OPENS');
const t0 = Date.now(); await post('/api/one/voice-turn', {text: brief, fresh: true}); await reply(t0, 'open');
for (const p of process.argv.slice(2)) await speak(p);
await post('/api/one/voice-turn', {text: '(Kamal hung up. Keep any background work going; tell him next time.)'});
process.exit(0);
