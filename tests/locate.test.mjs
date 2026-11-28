import test from 'node:test';
import assert from 'node:assert/strict';
import { agyCandidates, resolveAgy, compareVersions, agyVersion, installerCommand, MIN_AGY_VERSION } from '../plugins/claude-leader/lib/locate.mjs';
import { fakeAgy } from './helpers.mjs';

test('candidates follow the documented order on macOS', () => {
  const c = agyCandidates({ env: { PATH: '/usr/bin:/opt/bin' }, platform: 'darwin', home: '/Users/u' });
  assert.deepEqual(c.map((x) => x.path), ['/usr/bin/agy', '/opt/bin/agy', '/Users/u/.local/bin/agy', '/Users/u/.gemini/bin/agy']);
  assert.deepEqual(c.map((x) => x.source), ['PATH', 'PATH', 'installer', 'ide-extension']);
});

test('candidates use agy.exe, the Path variable and LOCALAPPDATA on Windows', () => {
  const c = agyCandidates({ env: { Path: 'C:\\Tools', LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' }, platform: 'win32', home: 'C:\\Users\\u' });
  assert.deepEqual(c.map((x) => x.path), [
    'C:\\Tools\\agy.exe',
    'C:\\Users\\u\\.local\\bin\\agy.exe',
    'C:\\Users\\u\\.gemini\\bin\\agy.exe',
    'C:\\Users\\u\\AppData\\Local\\agy\\bin\\agy.exe',
  ]);
});

test('resolveAgy picks the first candidate that exists', () => {
  const found = resolveAgy({ env: { PATH: '/a' }, platform: 'darwin', home: '/h', config: {}, exists: (p) => p === '/h/.gemini/bin/agy' });
  assert.deepEqual(found, { command: ['/h/.gemini/bin/agy'], source: 'ide-extension' });
});

test('resolveAgy prefers the environment, then config, and skips a config path that does not exist', () => {
  const env = { PATH: '/a', CLAUDE_LEADER_AGY_CMD: '["node","fake.mjs"]' };
  assert.deepEqual(resolveAgy({ env, platform: 'darwin', home: '/h', config: {}, exists: () => false }), { command: ['node', 'fake.mjs'], source: 'env' });
  assert.deepEqual(resolveAgy({ env: { PATH: '' }, platform: 'darwin', home: '/h', config: { agyPath: '/x/agy' }, exists: (p) => p === '/x/agy' }), { command: ['/x/agy'], source: 'config' });
  assert.deepEqual(resolveAgy({ env: { PATH: '' }, platform: 'darwin', home: '/h', config: { agyPath: '/gone/agy' }, exists: (p) => p === '/h/.local/bin/agy' }), { command: ['/h/.local/bin/agy'], source: 'installer' });
  assert.equal(resolveAgy({ env: { PATH: '' }, platform: 'darwin', home: '/h', config: {}, exists: () => false }), null);
});

test('compareVersions compares numerically', () => {
  assert.equal(compareVersions('1.5.19', '1.5.2'), 1);
  assert.equal(compareVersions('1.5.19', '1.5.19'), 0);
  assert.equal(compareVersions('1.4.99', '1.5.0'), -1);
  assert.equal(compareVersions(MIN_AGY_VERSION, '1.5.19'), 0);
});

test('agyVersion reads the version from agy --version', async () => {
  assert.equal(await agyVersion({ command: [process.execPath, fakeAgy] }), '1.5.19');
  assert.equal(await agyVersion({ command: [process.execPath, fakeAgy] }, { env: { ...process.env, FAKE_AGY_VERSION: '1.4.0' } }), '1.4.0');
});

test('installerCommand uses the official installer for each platform', () => {
  assert.equal(installerCommand('darwin').display, 'curl -fsSL https://antigravity.google/cli/install.sh | bash');
  assert.equal(installerCommand('linux').command[0], 'bash');
  assert.equal(installerCommand('win32').display, 'irm https://antigravity.google/cli/install.ps1 | iex');
  assert.equal(installerCommand('win32').command[0], 'powershell');
});
