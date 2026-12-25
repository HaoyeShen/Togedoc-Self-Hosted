import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diskImage } from '../scripts/disk-image.mjs';

const busy = () => Object.assign(new Error('hdiutil failed'), {stderr:'create failed - Resource busy'});
const skipDelay = async () => {};

test('DMG packaging retries only transient conflicts and verifies the successful file', async () => {
  const commands = [], waits = [];
  const result = await diskImage('tmp','contents',(_, args) => {
    commands.push(args);
    if (commands.length <= 2) throw busy();
  }, async delay => waits.push(delay));
  assert.deepEqual(waits,[3000,8000]);
  assert.deepEqual(commands.map(args => args[0]), ['create','create','create','verify']);
  assert.equal(new Set(commands.slice(0, 3).map(args => args.at(-1))).size,3);
  assert.ok(commands[2].includes('APFS'));
  assert.equal(commands.at(-1).at(-1),result);
});

test('broken images are never returned, and a permanently busy disk has a bounded retry count', async () => {
  let calls = 0;
  await assert.rejects(diskImage('tmp','contents',(_, args) => {
    calls++;
    if (args[0] === 'verify') throw Error('checksum failure');
  },skipDelay), /checksum failure/);
  assert.equal(calls,2);
  calls = 0;
  await assert.rejects(diskImage('tmp','contents',() => {
    calls++; throw busy();
  },skipDelay), /hdiutil failed/);
  assert.equal(calls,4);
});
