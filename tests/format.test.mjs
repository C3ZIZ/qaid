import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pct, countdown, ago, bar, statusSegment, usageReport, lowWarnings, sessionNotice } from '../plugins/claude-leader/lib/format.mjs';
import { parseUsage } from '../plugins/claude-leader/lib/quota.mjs';
import { root } from './helpers.mjs';

const NOW = Date.parse('2026-11-28T16:27:00Z');
const cacheFrom = (name, extra = {}) => ({
  schemaVersion: 1,
  mode: 'account',
  readAt: '2026-11-28T16:25:00.000Z',
  lastAttemptAt: '2026-11-28T16:25:00.000Z',
  lastError: null,
  groups: parseUsage(JSON.parse(fs.readFileSync(path.join(root, 'tests', 'fixtures', name), 'utf8'))),
  ...extra,
});

test('pct rounds down without floating point surprises', () => {
  assert.equal(pct(0.5421816), '54%');
  assert.equal(pct(0.29), '29%');
  assert.equal(pct(1), '100%');
  assert.equal(pct(null), '?');
});

test('countdown shows days and hours, hours and minutes, or minutes', () => {
  assert.equal(countdown('2026-12-04T14:10:53Z', NOW), '5d 21h');
  assert.equal(countdown('2026-11-28T19:06:09Z', NOW), '2h 40m');
  assert.equal(countdown('2026-11-28T16:30:00Z', NOW), '3m');
  assert.equal(countdown('2026-11-28T16:00:00Z', NOW), 'now');
  assert.equal(countdown(null, NOW), null);
});

test('ago describes the age of a reading', () => {
  assert.equal(ago('2026-11-28T16:26:30Z', NOW), 'just now');
  assert.equal(ago('2026-11-28T16:25:00Z', NOW), '2m ago');
  assert.equal(ago(null, NOW), 'never');
});

test('bar fills ten cells', () => {
  assert.equal(bar(0.54), '█████░░░░░');
  assert.equal(bar(null), '░░░░░░░░░░');
});

test('the status segment shows each group, the nearest reset, and "full" for untouched groups', () => {
  assert.equal(statusSegment(cacheFrom('usage-account.json'), NOW, { color: false }), 'AG Gem 5h 99% wk 54% ↻5d 21h │ C+G full');
});

test('the status segment colors low numbers red and yellow', () => {
  const s = statusSegment(cacheFrom('usage-low.json'), NOW, { color: true });
  assert.ok(s.includes('\x1b[33m25%\x1b[0m'), 'yellow below 30%');
  assert.ok(s.includes('\x1b[31m12%\x1b[0m'), 'red below 15%');
});

test('the status segment covers missing, API-key, failed and old readings', () => {
  assert.equal(statusSegment(null, NOW), 'AG …');
  assert.equal(statusSegment({ mode: 'api-key', groups: [] }, NOW), 'AG api-key');
  assert.equal(statusSegment({ mode: 'unknown', groups: [], readAt: null, lastError: { at: '2026-11-28T16:26:00Z', message: 'x' } }, NOW), 'AG ⚠ /claude-leader:doctor');
  const old = cacheFrom('usage-account.json', { readAt: '2026-11-28T15:00:00.000Z', lastError: { at: '2026-11-28T16:00:00.000Z', message: 'x' } });
  assert.ok(statusSegment(old, NOW, { color: false }).endsWith(' (old) ⚠'));
});

test('the usage report lists both windows per group and says "full" instead of a 1970 reset', () => {
  const text = usageReport(cacheFrom('usage-account.json'), NOW);
  assert.match(text, /^Antigravity quota · read 2m ago/);
  assert.match(text, /Gemini\s+5-hour\s+██████████ 99%\s+resets in 2h 40m/);
  assert.match(text, /weekly\s+█████░░░░░ 54%\s+resets in 5d 21h/);
  assert.match(text, /Claude\+GPT\s+5-hour\s+██████████ 100%\s+full/);
  assert.doesNotMatch(text, /1970|resets in now/);
});

test('the usage report explains a missing reading, API-key mode and a failed refresh', () => {
  assert.match(usageReport(null, NOW), /No Antigravity quota has been read yet/);
  assert.match(usageReport({ mode: 'api-key', groups: [] }, NOW), /Gemini API key/);
  const failed = cacheFrom('usage-account.json', { lastError: { at: '2026-11-28T16:26:00.000Z', message: 'not signed in' } });
  assert.match(usageReport(failed, NOW), /Last refresh failed 1m ago: not signed in/);
});

test('low warnings name each bucket under 20%', () => {
  assert.deepEqual(lowWarnings(cacheFrom('usage-low.json'), NOW), ['Gemini weekly quota is at 12%, resets in 5d 21h']);
  assert.deepEqual(lowWarnings(cacheFrom('usage-account.json'), NOW), []);
});

test('the session notice is one line, with warnings when quota is low', () => {
  assert.equal(sessionNotice(cacheFrom('usage-account.json'), NOW).line, 'Antigravity quota: Gem 5h 99% wk 54% ↻5d 21h │ C+G full');
  assert.match(sessionNotice(cacheFrom('usage-low.json'), NOW).line, / · Low: Gemini weekly quota is at 12%/);
  assert.match(sessionNotice(null, NOW).line, /unavailable \(not read yet\)\. Run \/claude-leader:doctor/);
  assert.match(sessionNotice({ mode: 'api-key', groups: [] }, NOW).line, /not available with a Gemini API key/);
});
