import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox, qaid, agyCalls, pluginVersion } from './helpers.mjs';

test('usage before any reading says how to start', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const r = qaid(['usage'], { env: s.env });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /No Antigravity quota has been read yet/);
  assert.equal(agyCalls(s.logFile).length, 0);
});

test('usage --refresh reads quota, prints the report and saves the cache', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const r = qaid(['usage', '--refresh'], { env: s.env });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /Gemini\s+5-hour/);
  assert.match(r.stdout, /54%/);
  assert.match(r.stdout, /full/);
  assert.ok(fs.existsSync(path.join(s.stateDir, 'quota-cache.json')));
  assert.deepEqual(agyCalls(s.logFile)[0].slice(0, 4), ['-p', '/usage', '--output-format', 'json']);
});

test('usage --json prints the cache', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  qaid(['refresh'], { env: s.env });
  const cache = JSON.parse(qaid(['usage', '--json'], { env: s.env }).stdout);
  assert.equal(cache.mode, 'account');
  assert.equal(cache.groups.length, 2);
});

test('a failed refresh is reported, not thrown', (t) => {
  const s = sandbox({ FAKE_AGY_MODE: 'signed-out' }); t.after(s.cleanup);
  const r = qaid(['usage', '--refresh'], { env: s.env });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /Last refresh failed just now: Error: not signed in/);
});

test('API-key mode is explained', (t) => {
  const s = sandbox({ FAKE_AGY_MODE: 'api-key' }); t.after(s.cleanup);
  assert.match(qaid(['usage', '--refresh'], { env: s.env }).stdout, /Gemini API key/);
});

test('refresh does nothing while another refresh holds the lock', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  fs.mkdirSync(s.stateDir, { recursive: true });
  fs.writeFileSync(path.join(s.stateDir, 'refresh.lock'), '1');
  assert.equal(qaid(['refresh'], { env: s.env }).code, 0);
  assert.equal(agyCalls(s.logFile).length, 0);
});

test('help, version and unknown commands', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  assert.match(qaid([], { env: s.env }).stdout, /Usage:/);
  assert.equal(qaid(['version'], { env: s.env }).stdout.trim(), pluginVersion());
  assert.equal(qaid(['nope'], { env: s.env }).code, 64);
});

test('the background refresh skips a fresh reading and keeps its lock as a one-minute timer', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  qaid(['refresh'], { env: s.env });
  assert.equal(agyCalls(s.logFile).length, 1);
  assert.ok(fs.existsSync(path.join(s.stateDir, 'refresh.lock')), 'the lock stays as the back-off timer');
  fs.rmSync(path.join(s.stateDir, 'refresh.lock'));
  qaid(['refresh'], { env: s.env });
  assert.equal(agyCalls(s.logFile).length, 1, 'a fresh reading is not read again');
});

test('an unexpected error prints one line instead of a stack trace', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, (t) => {
  const s = sandbox(); t.after(s.cleanup);
  fs.mkdirSync(s.configDir, { recursive: true });
  const file = path.join(s.configDir, 'settings.json');
  fs.writeFileSync(file, '{}');
  fs.chmodSync(file, 0o000);
  t.after(() => { try { fs.chmodSync(file, 0o600); } catch { /* the sandbox is already gone */ } });
  const r = qaid(['statusline', 'install'], { env: s.env });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /^qaid statusline: .*EACCES.*Run \/qaid:doctor/);
  assert.doesNotMatch(r.stderr, /\n\s+at /);
});
