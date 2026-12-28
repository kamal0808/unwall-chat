// What Coach says -> which move's photos come up. Run: node tools/coach-move-test.mjs
import assert from 'node:assert';
import {readFileSync} from 'node:fs';
const page = readFileSync(new URL('../cf/public/coach.html', import.meta.url), 'utf8');
const src = page.slice(page.indexOf('const PHOTOS'), page.indexOf('const clearMove'));
const el = {dataset: {}};
const showMove = new Function('$', 'Image', 'document', 'let goal, eyes, told;' + src + 'return showMove')(() => el, class {}, {body: {classList: {add() {}}}});
for (const [said, want] of [
  ['Coach here. One 2 kilo plate on each side.', 'plates'],
  ['Coach here. Grab the dumbbells. Shoulder press, ten. Copy the photo.', 'Shoulder press'],
  ['Good. Shoulder press done. Now curl, ten.', 'Curl'],
  ['Hold that thought. Row, ten. Go.', 'Row'],
  ['So the sheet has two empty rows, and a row is missing.', 'Row'], // work talk: photo stays as it was
  ['Push the chair out of the way first. Squat, twelve.', 'Squat'],
  ['Arm circles, twenty.', 'Arm circles'], ['Air squat, twelve.', 'Squat, no weights'], ['Two kilos each. What did the client say?', 'Squat, no weights'],
]) { showMove(said); assert.equal(el.dataset.now, want, said) }
showMove('Curl, ten.'); showMove('Two empty rows in the sheet.'); assert.equal(el.dataset.now, 'Curl');
console.log('ok');

// every move on the page can be counted, and the counter needs a full down and up for each rep
globalThis.document ??= {};
const {counter} = await import('../cf/public/watch.js');
for (const [, name] of src.matchAll(/^  \[\/.*?\/i, '([^']+)'/gm)) assert.doesNotThrow(() => counter(name).see({at: Array(33).fill({x: 0, y: 0, visibility: 0}), world: [], wide: 1}, 0), name);
const arm = deg => { const at = Array.from({length: 33}, () => ({x: 0, y: 0, z: 0, visibility: 1})), a = deg * Math.PI / 180;
  for (const [s, e, w] of [[11, 13, 15], [12, 14, 16]]) { at[s] = {x: 0, y: 0, z: 0, visibility: 1}; at[e] = {x: 0, y: 1, z: 0, visibility: 1}; at[w] = {x: Math.sin(a), y: 1 - Math.cos(a), z: 0, visibility: 1} } return {at, world: at, wide: 1} };
const c = counter('Curl'); let t = 0; const hold = d => { for (let i = 0; i < 10; i++) c.see(arm(d), t += 80) };
hold(60); assert.equal(c.n, 0, 'starting bent is not a rep');
for (let i = 0; i < 3; i++) { hold(170); hold(60) } assert.equal(c.n, 3);
for (let i = 0; i < 3; i++) { hold(100); hold(60) } assert.equal(c.n, 3, 'half reps do not count');
console.log('counter ok');
