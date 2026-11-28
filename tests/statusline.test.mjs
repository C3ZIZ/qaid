import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox, qaid, agyCalls, waitFor } from './helpers.mjs';

const settingsFile = (s) => path.join(s.configDir, 'settings.json');
const readSettings = (s) => JSON.parse(fs.readFileSync(settingsFile(s), 'utf8'));
const writeSettings = (s, value) => {
  fs.mkdirSync(s.configDir, { recursive: true });
  fs.writeFileSync(settingsFile(s), typeof value === 'string' ? value : JSON.stringify(value));
};
const writeCache = (s, { readAt, lastAttemptAt = readAt }) => {
  qaid(['refresh'], { env: s.env });
  const file = path.join(s.stateDir, 'quota-cache.json');
  const cache = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...cache, readAt, lastAttemptAt }));
  fs.rmSync(s.logFile, { force: true });
  fs.rmSync(path.join(s.stateDir, 'refresh.lock'), { force: true });
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('a fresh reading renders without starting agy', async (t) => {
  const s = sandbox(); t.after(s.cleanup);
  writeCache(s, { readAt: new Date().toISOString() });
  const r = qaid(['statusline'], { env: s.env, input: '{}' });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /^AG Gem 5h /);
  await sleep(1000);
  assert.equal(agyCalls(s.logFile).length, 0);
});

test('an old reading starts one background refresh', async (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const old = new Date(Date.now() - 10 * 60_000).toISOString();
  writeCache(s, { readAt: old });
  qaid(['statusline'], { env: s.env, input: '{}' });
  assert.ok(await waitFor(() => agyCalls(s.logFile).length === 1, 8000), 'background refresh ran');
});

test('retry back-off: no new refresh within a minute of a failed attempt', async (t) => {
  const s = sandbox({ FAKE_AGY_MODE: 'signed-out' }); t.after(s.cleanup);
  writeCache(s, { readAt: new Date(Date.now() - 10 * 60_000).toISOString(), lastAttemptAt: new Date().toISOString() });
  for (let i = 0; i < 3; i++) qaid(['statusline'], { env: s.env, input: '{}' });
  await sleep(1500);
  assert.equal(agyCalls(s.logFile).length, 0);
});

test('install writes the launcher command into a new settings file', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const r = qaid(['statusline', 'install'], { env: s.env });
  assert.equal(r.code, 0);
  const { statusLine } = readSettings(s);
  assert.equal(statusLine.type, 'command');
  assert.match(statusLine.command, /^node ".*qaid\/bin\/qaid\.mjs" statusline$/);
  assert.ok(fs.existsSync(path.join(s.stateDir, 'bin', 'qaid.mjs')));
});

test("install keeps the user's status line first and uninstall restores it", (t) => {
  const s = sandbox(); t.after(s.cleanup);
  writeSettings(s, { theme: 'dark', statusLine: { type: 'command', command: 'echo mine', padding: 2 } });
  writeCache(s, { readAt: new Date().toISOString() });
  qaid(['statusline', 'install'], { env: s.env });
  assert.equal(readSettings(s).theme, 'dark');
  assert.equal(readSettings(s).statusLine.padding, 2);
  assert.match(qaid(['statusline'], { env: s.env, input: '{}' }).stdout, /^mine │ AG Gem/);
  assert.equal(qaid(['statusline', 'uninstall'], { env: s.env }).code, 0);
  assert.deepEqual(readSettings(s).statusLine, { type: 'command', command: 'echo mine', padding: 2 });
});

test('installing twice never wraps our own status line', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  qaid(['statusline', 'install'], { env: s.env });
  assert.match(qaid(['statusline', 'install'], { env: s.env }).stdout, /already installed/);
  qaid(['statusline', 'uninstall'], { env: s.env });
  assert.equal(readSettings(s).statusLine, undefined);
});

test('settings that are not plain JSON are left byte-for-byte unchanged', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const text = '{\n  // my comment\n  "theme": "dark",\n}\n';
  writeSettings(s, text);
  const r = qaid(['statusline', 'install'], { env: s.env });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /not valid JSON/);
  assert.equal(fs.readFileSync(settingsFile(s), 'utf8'), text);
});

test('uninstall leaves a status line that is not ours alone', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  writeSettings(s, { statusLine: { type: 'command', command: 'echo mine' } });
  assert.equal(qaid(['statusline', 'uninstall'], { env: s.env }).code, 1);
  assert.equal(readSettings(s).statusLine.command, 'echo mine');
});

test("a slow user status line does not hold ours back", (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const slow = `"${process.execPath}" -e "setTimeout(() => {}, 5000)"`;
  writeSettings(s, { statusLine: { type: 'command', command: slow } });
  writeCache(s, { readAt: new Date().toISOString() });
  qaid(['statusline', 'install'], { env: s.env });
  const started = Date.now();
  const r = qaid(['statusline'], { env: s.env, input: '{}' });
  assert.ok(Date.now() - started < 4000, 'returned within 4 seconds');
  assert.match(r.stdout, /^AG Gem/);
});

test('a custom QAID_HOME still recognises the installed status line', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const env = { ...s.env, QAID_HOME: path.join(s.home, 'custom-state') };
  assert.equal(qaid(['statusline', 'install'], { env }).code, 0);
  assert.equal(qaid(['statusline', 'uninstall'], { env }).code, 0);
});
