import test from 'node:test';
import assert from 'node:assert/strict';
import { releaseVersion, calverFromSemver, isNewerTag } from '../scripts/release-lib.mjs';

test('the release version is the moment in Riyadh time, as a tag and as a semver plugin version', () => {
  assert.deepEqual(releaseVersion(new Date('2026-11-28T16:39:00Z')), {
    calver: '26.11.28.19.39',
    tag: 'v26.11.28.19.39',
    semver: '26.11.281939',
  });
});

test('early days, hours and minutes keep a valid semver with no leading zeros', () => {
  const v = releaseVersion(new Date('2026-12-31T22:05:00Z'));
  assert.equal(v.calver, '27.01.01.01.05');
  assert.equal(v.semver, '27.1.10105');
  assert.match(v.semver, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
});

test('the semver plugin version converts back to its tag', () => {
  assert.equal(calverFromSemver('26.11.281939'), '26.11.28.19.39');
  assert.equal(calverFromSemver('27.1.10105'), '27.01.01.01.05');
  assert.equal(calverFromSemver('0.1.0'), null);
});

test('a later release always has a greater semver', () => {
  const a = releaseVersion(new Date('2026-11-30T20:59:00Z')).semver;
  const b = releaseVersion(new Date('2026-11-30T21:00:00Z')).semver;
  const cmp = (x, y) => { const p = x.split('.').map(Number); const q = y.split('.').map(Number); for (let i = 0; i < 3; i++) if (p[i] !== q[i]) return p[i] - q[i]; return 0; };
  assert.ok(cmp(b, a) > 0, `${b} > ${a}`);
});

test('isNewerTag compares release tags by time', () => {
  assert.equal(isNewerTag('v26.11.28.19.39', null), true);
  assert.equal(isNewerTag('v26.11.28.19.39', 'v26.11.28.19.38'), true);
  assert.equal(isNewerTag('v26.11.28.19.39', 'v26.11.28.19.39'), false);
  assert.equal(isNewerTag('v26.11.28.19.39', 'v26.12.01.00.00'), false);
});
