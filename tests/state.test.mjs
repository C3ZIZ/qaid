import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readJson, writeJsonAtomic, tryLock, unlock, backupText } from '../plugins/qaid/lib/state.mjs';
import { claudeConfigDir, stateDir, homeDir, shellPath } from '../plugins/qaid/lib/platform.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'qaid-state-'));

test('readJson returns the fallback for a missing file', () => {
  assert.deepEqual(readJson(path.join(tmp(), 'missing.json'), { a: 1 }), { a: 1 });
});

test('readJson returns the fallback for a corrupt file instead of throwing', () => {
  const file = path.join(tmp(), 'bad.json');
  fs.writeFileSync(file, '{ not json');
  assert.equal(readJson(file, null), null);
});

test('readJson accepts a UTF-8 byte order mark', () => {
  const file = path.join(tmp(), 'bom.json');
  fs.writeFileSync(file, '\uFEFF{"ok":true}');
  assert.deepEqual(readJson(file), { ok: true });
});

test('writeJsonAtomic creates folders, replaces the file and leaves no temp files', () => {
  const file = path.join(tmp(), 'a', 'b', 'c.json');
  writeJsonAtomic(file, { v: 1 });
  writeJsonAtomic(file, { v: 2 });
  assert.deepEqual(readJson(file), { v: 2 });
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['c.json']);
});

test('tryLock refuses a fresh lock and breaks a stale one', () => {
  const file = path.join(tmp(), 'x.lock');
  assert.equal(tryLock(file, 60_000), true);
  assert.equal(tryLock(file, 60_000), false);
  const old = new Date(Date.now() - 120_000);
  fs.utimesSync(file, old, old);
  assert.equal(tryLock(file, 60_000), true);
  unlock(file);
  assert.equal(fs.existsSync(file), false);
});

test('backupText writes into a timestamped backup folder', () => {
  const dir = tmp();
  const file = backupText(dir, 'settings.json', '{"x":1}', new Date('2026-11-28T10:00:00Z'));
  assert.equal(path.relative(dir, file), path.join('backups', '2026-11-28T10-00-00-000Z', 'settings.json'));
  assert.equal(fs.readFileSync(file, 'utf8'), '{"x":1}');
});

test('folders follow CLAUDE_CONFIG_DIR, QAID_HOME and QAID_FAKE_HOME', () => {
  assert.equal(claudeConfigDir({ CLAUDE_CONFIG_DIR: '/c' }), '/c');
  assert.equal(stateDir({ CLAUDE_CONFIG_DIR: '/c' }), path.join('/c', 'qaid'));
  assert.equal(stateDir({ QAID_HOME: '/s' }), '/s');
  assert.equal(homeDir({ QAID_FAKE_HOME: '/h' }), '/h');
  assert.equal(claudeConfigDir({ QAID_FAKE_HOME: '/h' }), path.join('/h', '.claude'));
});

test('shellPath uses forward slashes', () => {
  assert.equal(shellPath(['a', 'b', 'c'].join(path.sep)), 'a/b/c');
});

test('writeJsonAtomic writes through a symlink and keeps the file mode', { skip: process.platform === 'win32' }, () => {
  const dir = tmp();
  const real = path.join(dir, 'real.json');
  const link = path.join(dir, 'link.json');
  fs.writeFileSync(real, '{}');
  fs.chmodSync(real, 0o600);
  fs.symlinkSync(real, link);
  writeJsonAtomic(link, { v: 1 });
  assert.ok(fs.lstatSync(link).isSymbolicLink(), 'the link is still a link');
  assert.deepEqual(readJson(real), { v: 1 });
  assert.equal(fs.statSync(real).mode & 0o777, 0o600);
});

test('backups are private to the user', { skip: process.platform === 'win32' }, () => {
  const file = backupText(tmp(), 'settings.json', '{"env":{"TOKEN":"x"}}');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test('breaking a stale lock leaves only the new lock behind', () => {
  const dir = tmp();
  const file = path.join(dir, 'x.lock');
  fs.writeFileSync(file, '1');
  const old = new Date(Date.now() - 120_000);
  fs.utimesSync(file, old, old);
  assert.equal(tryLock(file, 60_000), true);
  assert.deepEqual(fs.readdirSync(dir), ['x.lock']);
});
