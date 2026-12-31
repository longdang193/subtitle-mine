const {before, test} = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync, statSync} = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..', '..');
const unpacked = path.join(root, 'build', 'chrome-mining');
const read = file => readFileSync(path.join(unpacked, file), 'utf8');

before(() => {
  // Exercise the actual build used by Load unpacked, not a second copy of its source list.
  execFileSync(process.execPath, [path.join(root, 'chrome-mining', 'build.js')], {cwd: root});
});

test('unpacked extension contains valid manifest-referenced files', () => {
  const manifest = JSON.parse(read('manifest.json'));
  assert.equal(manifest.manifest_version, 3);
  const main = manifest.content_scripts.find(script => script.world === 'MAIN');
  const mine = manifest.content_scripts.find(script => script.js.includes('content.js'));
  assert.ok(main.js.includes('page/hook.js'));
  assert.ok(mine.js.indexOf('data/captions.js') >= 0);
  assert.ok(mine.js.indexOf('data/captions.js') < mine.js.indexOf('data/mining.js'));
  assert.ok(mine.js.indexOf('data/mining.js') < mine.js.indexOf('content.js'));
  const scripts = [manifest.background.service_worker, ...manifest.content_scripts.flatMap(script => script.js)];
  for (const file of scripts) new vm.Script(read(file), {filename: file});
  for (const file of [...Object.values(manifest.icons), ...manifest.content_scripts.flatMap(script => script.css || [])]) {
    assert.ok(statSync(path.join(unpacked, file)).size > 0, file);
  }
});

test('packaged inherited hook and parser produce an exact mining payload from raw captions', {timeout: 2000}, async () => {
  const body = JSON.stringify({events: [
    {tStartMs: 0, dDurationMs: 2500, segs: [{utf8: '😀 Garten und ', tOffsetMs: 0}, {utf8: 'Garten', tOffsetMs: 1200}]},
    {tStartMs: 2000, dDurationMs: 2000, segs: [{utf8: 'sind schön.'}]},
  ]});
  const location = new URL('https://www.youtube.com/watch?v=abcdefghijk');
  let capture;
  const delivered = new Promise(resolve => { capture = resolve; });
  // No outbound request or real cookies: emulate the player's response and window messaging in the page world.
  const page = vm.createContext({
    URL, Request, TextDecoder, location,
    XMLHttpRequest: class {open() {}},
    fetch: async () => new Response(body),
    postMessage: (data, origin) => capture({data, origin}),
  });
  page.window = page;
  vm.runInContext(read('page/hook.js'), page);
  const response = await page.fetch('https://www.youtube.com/api/timedtext?v=abcdefghijk&lang=de&fmt=json3');
  const {data, origin} = await delivered;
  assert.equal(await response.text(), body); // hook must not consume or change the player's response
  assert.equal(origin, location.origin);
  assert.equal(data.dualsub, 'track');
  assert.equal(data.videoId, 'abcdefghijk');
  assert.equal(data.lang, 'de');
  assert.equal(data.text, body);

  // The isolated content world loads the exact same packaged scripts as the manifest, in order.
  const content = vm.createContext({});
  vm.runInContext(read('data/captions.js'), content);
  vm.runInContext(read('data/mining.js'), content);
  const {DualSub, SubtitleMine} = content;
  const parsed = DualSub.parseCaptions(data.text);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].end, 2); // overlapping timedtext events clipped to the next start
  const cues = SubtitleMine.miningCues(parsed, data.lang);
  const cue = cues[DualSub.activeLine(cues, 1.5)];
  assert.equal(cue.text, '😀 Garten und Garten');
  const tokens = SubtitleMine.words(cue.text, data.lang).filter(token => token.text === 'Garten');
  assert.equal(tokens.length, 2);
  const payload = SubtitleMine.selectedPayload(cue, tokens[1].start, tokens[1].end);
  assert.equal(payload.type, 'mine');
  assert.equal(payload.sentence, '😀 Garten und Garten sind schön.');
  assert.equal(payload.expression, 'Garten');
  assert.equal(payload.start, 14);
  assert.equal(payload.end, 20);
  assert.equal(payload.sentence.slice(payload.start, payload.end), payload.expression);
  assert.ok(SubtitleMine.validPayload(payload));
  assert.equal(DualSub.stepLine(cues, 1.5, 1), 1);
});
