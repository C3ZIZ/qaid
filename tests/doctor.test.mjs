import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox, qaid } from './helpers.mjs';
import { findApp } from '../plugins/claude-leader/lib/doctor.mjs';

const noAgy = () => sandbox({ CLAUDE_LEADER_AGY_CMD: undefined, PATH: path.dirname(process.execPath), Path: undefined });

test('doctor is ready when agy is installed, current and signed in', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const r = qaid(['doctor'], { env: s.env });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /✓ Antigravity CLI: .* \(env\)/);
  assert.match(r.stdout, /✓ agy version 1\.5\.19/);
  assert.match(r.stdout, /✓ Signed in; quota readable/);
  assert.match(r.stdout, /Ready\./);
});

test('doctor explains a missing CLI and how to install it', (t) => {
  const s = noAgy(); t.after(s.cleanup);
  const r = qaid(['doctor'], { env: s.env });
  assert.equal(r.code, 1);
  assert.match(r.stdout, /✗ Antigravity CLI not found/);
  assert.match(r.stdout, /qaid install-agy/);
});

test('doctor flags an old CLI and a signed-out account', (t) => {
  const s = sandbox({ FAKE_AGY_VERSION: '1.4.0', FAKE_AGY_MODE: 'signed-out' }); t.after(s.cleanup);
  const r = qaid(['doctor'], { env: s.env });
  assert.equal(r.code, 1);
  assert.match(r.stdout, /✗ agy version 1\.4\.0 \(needs 1\.5\.19 or newer\)/);
  assert.match(r.stdout, /✗ Quota could not be read: Error: not signed in/);
  assert.match(r.stdout, /run agy once in a terminal/);
});

test('doctor accepts API-key mode with a note', (t) => {
  const s = sandbox({ FAKE_AGY_MODE: 'api-key' }); t.after(s.cleanup);
  const r = qaid(['doctor'], { env: s.env });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /Gemini API key/);
});

test('doctor reports the App and the IDE extension when present', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  fs.mkdirSync(path.join(s.home, '.vscode', 'extensions', 'google.google-antigravity-1.13.0'), { recursive: true });
  const report = JSON.parse(qaid(['doctor', '--json'], { env: s.env }).stdout);
  assert.match(report.checks.find((c) => c.id === 'ide').detail, /google\.google-antigravity-1\.13\.0/);
  assert.equal(findApp({ env: { CLAUDE_LEADER_FAKE_HOME: '/h' }, platform: 'darwin', exists: (p) => p === '/Applications/Antigravity.app' }), '/Applications/Antigravity.app');
  assert.equal(findApp({ env: { CLAUDE_LEADER_FAKE_HOME: '/h' }, platform: 'linux', exists: () => true }), null);
});

test('install-agy asks first and never runs the installer without --yes', (t) => {
  const s = noAgy(); t.after(s.cleanup);
  const r = qaid(['install-agy'], { env: s.env });
  assert.equal(r.code, 3);
  assert.match(r.stdout, /antigravity\.google\/cli\/install\.(sh|ps1)/);
  assert.match(r.stdout, /--yes/);
});

test('install-agy does nothing when agy is already installed', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const r = qaid(['install-agy', '--yes'], { env: s.env });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /already installed/);
});

test('update-agy runs agy update', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const r = qaid(['update-agy'], { env: s.env });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /up to date/);
});
