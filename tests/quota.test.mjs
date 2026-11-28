import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseUsage, readUsage, recordQuota, loadQuota, cacheFile, ageMs } from '../plugins/claude-leader/lib/quota.mjs';
import { root, fakeAgy } from './helpers.mjs';

const fixture = (name) => JSON.parse(fs.readFileSync(path.join(root, 'tests', 'fixtures', name), 'utf8'));
const agy = { command: [process.execPath, fakeAgy] };
const envWith = (mode) => ({ ...process.env, FAKE_AGY_MODE: mode, FAKE_AGY_LOG: '' });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'qaid-quota-'));

test('parseUsage reads both groups from real agy output', () => {
  const [gemini, thirdParty] = parseUsage(fixture('usage-account.json'));
  assert.equal(gemini.key, 'gemini');
  assert.equal(gemini.label, 'Gemini');
  assert.equal(gemini.short, 'Gem');
  assert.ok(gemini.models.includes('Gemini 4 Neon'));
  assert.equal(gemini.h5.remaining, 0.9993739128112793);
  assert.equal(gemini.weekly.resetAt, '2026-12-04T14:10:53.000Z');
  assert.equal(thirdParty.key, '3p');
  assert.equal(thirdParty.label, 'Claude+GPT');
  assert.equal(thirdParty.h5.remaining, 1);
});

test('a bucket that was never used has no reset time', () => {
  const [, thirdParty] = parseUsage(fixture('usage-account.json'));
  assert.equal(thirdParty.h5.resetAt, null);
  assert.equal(thirdParty.weekly.resetAt, null);
});

test('parseUsage clamps odd fractions, treats missing ones as unknown, and rejects output without groups', () => {
  const top = { command: { data: { groups: [{ name: 'X Models', buckets: [
    { id: 'x-5h', window: '5h', remaining_fraction: 1.7 },
    { id: 'x-weekly', window: 'weekly' },
  ] }] } } };
  const [g] = parseUsage(top);
  assert.equal(g.key, 'x');
  assert.equal(g.label, 'X Models');
  assert.equal(g.h5.remaining, 1);
  assert.equal(g.weekly.remaining, null);
  assert.throws(() => parseUsage({ command: {} }), /no quota groups/);
});

test('readUsage returns groups when signed in', async () => {
  const r = await readUsage(agy, { env: envWith('account') });
  assert.equal(r.status, 'ok');
  assert.equal(r.groups.length, 2);
});

test('readUsage recognises API-key mode by exit code 2', async () => {
  assert.deepEqual(await readUsage(agy, { env: envWith('api-key') }), { status: 'api-key' });
});

test('readUsage reports sign-in errors, non-JSON output and timeouts as errors', async () => {
  const signedOut = await readUsage(agy, { env: envWith('signed-out') });
  assert.equal(signedOut.status, 'error');
  assert.match(signedOut.error, /not signed in/);
  assert.equal((await readUsage(agy, { env: envWith('garbage') })).status, 'error');
  const slow = await readUsage(agy, { env: envWith('slow'), timeoutMs: 500 });
  assert.equal(slow.status, 'error');
  assert.match(slow.error, /in time/);
});

test('recordQuota keeps the last good groups when a later read fails', () => {
  const dir = tmp();
  const groups = parseUsage(fixture('usage-account.json'));
  recordQuota(dir, { status: 'ok', groups }, Date.parse('2026-11-28T10:00:00Z'));
  const after = recordQuota(dir, { status: 'error', error: 'boom' }, Date.parse('2026-11-28T10:05:00Z'));
  assert.equal(after.mode, 'account');
  assert.equal(after.readAt, '2026-11-28T10:00:00.000Z');
  assert.equal(after.lastAttemptAt, '2026-11-28T10:05:00.000Z');
  assert.equal(after.groups.length, 2);
  assert.deepEqual(after.lastError, { at: '2026-11-28T10:05:00.000Z', message: 'boom' });
  assert.deepEqual(loadQuota(dir), after);
});

test('recordQuota records API-key mode with no groups', () => {
  const c = recordQuota(tmp(), { status: 'api-key' });
  assert.equal(c.mode, 'api-key');
  assert.deepEqual(c.groups, []);
});

test('loadQuota ignores a corrupt cache and ageMs is Infinity without a read', () => {
  const dir = tmp();
  fs.writeFileSync(cacheFile(dir), '{ broken');
  assert.equal(loadQuota(dir), null);
  assert.equal(ageMs(null), Infinity);
  assert.equal(ageMs({ readAt: '2026-11-28T10:00:00Z' }, Date.parse('2026-11-28T10:01:00Z')), 60_000);
});
