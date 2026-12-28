// What Coach says -> which move's photos come up. Run: node tools/coach-move-test.mjs
import assert from 'node:assert';
import {readFileSync} from 'node:fs';
const page = readFileSync(new URL('../cf/public/coach.html', import.meta.url), 'utf8');
const src = page.slice(page.indexOf('const PHOTOS'), page.indexOf('const clearMove'));
const el = {dataset: {}};
const showMove = new Function('$', 'Image', 'document', src + 'return showMove')(() => el, class {}, {body: {classList: {add() {}}}});
for (const [said, want] of [
  ['Coach here. Grab the dumbbells. Shoulder press, ten. Copy the photo.', 'Shoulder press'],
  ['Good. Shoulder press done. Now curl, ten.', 'Curl'],
  ['Hold that thought. Row, ten. Go.', 'Row'],
  ['So the sheet has two empty rows, and a row is missing.', 'Row'], // work talk: photo stays as it was
  ['Push the chair out of the way first. Squat, twelve.', 'Squat'],
  ['Arm circles, twenty.', 'Arm circles'], ['Push-ups, ten.', 'Desk push-up'], ['What did the client say?', 'Desk push-up'],
]) { showMove(said); assert.equal(el.dataset.now, want, said) }
showMove('Curl, ten.'); showMove('Two empty rows in the sheet.'); assert.equal(el.dataset.now, 'Curl');
console.log('ok');
