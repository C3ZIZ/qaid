import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { sandbox, qaid, agyCalls, pluginDir, root } from './helpers.mjs';

const launcher = (s) => path.join(s.stateDir, 'bin', 'qaid.mjs');
const runLauncher = (s, args) => spawnSync(process.execPath, [launcher(s), ...args], { env: s.env, encoding: 'utf8' });

test('hooks.json runs qaid at session start through the plugin root', () => {
  const hooks = JSON.parse(fs.readFileSync(path.join(pluginDir, 'hooks', 'hooks.json'), 'utf8'));
  const entry = hooks.hooks.SessionStart[0];
  assert.equal(entry.matcher, 'startup|resume|clear|compact');
  assert.equal(entry.hooks[0].command, 'node "${CLAUDE_PLUGIN_ROOT}/bin/qaid.mjs" hook session-start');
});

test('the hook prints a quota line for the user and the same line for Claude', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const r = qaid(['hook', 'session-start'], { env: s.env });
  assert.equal(r.code, 0);
  const output = JSON.parse(r.stdout);
  assert.match(output.systemMessage, /^Antigravity quota: Gem 5h 99% wk 54%/);
  assert.equal(output.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.match(output.hookSpecificOutput.additionalContext, /Antigravity quota: Gem/);
});

test('the hook installs the launcher and records the plugin folder', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  qaid(['hook', 'session-start'], { env: s.env });
  assert.equal(fs.readFileSync(path.join(s.stateDir, 'plugin-root.txt'), 'utf8').trim(), pluginDir);
  const r = runLauncher(s, ['usage']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /Antigravity quota · read/);
});

test('a second session start within two minutes reuses the saved reading', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  qaid(['hook', 'session-start'], { env: s.env });
  qaid(['hook', 'session-start'], { env: s.env });
  assert.equal(agyCalls(s.logFile).length, 1);
});

test('the hook never fails the session, even when agy is signed out', (t) => {
  const s = sandbox({ FAKE_AGY_MODE: 'signed-out' }); t.after(s.cleanup);
  const r = qaid(['hook', 'session-start'], { env: s.env });
  assert.equal(r.code, 0);
  assert.match(JSON.parse(r.stdout).systemMessage, /unavailable \(Error: not signed in/);
});

test('the hook reports a broken state folder instead of crashing', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  fs.mkdirSync(path.dirname(s.stateDir), { recursive: true });
  fs.writeFileSync(s.stateDir, 'a file where the folder should be');
  const r = qaid(['hook', 'session-start'], { env: s.env });
  assert.equal(r.code, 0);
  assert.match(JSON.parse(r.stdout).systemMessage, /startup check failed/);
});

test('the launcher follows the plugin folder to a new version', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  qaid(['hook', 'session-start'], { env: s.env });
  const copy = path.join(s.home, 'plugin-v2');
  fs.cpSync(pluginDir, copy, { recursive: true });
  fs.writeFileSync(path.join(s.stateDir, 'plugin-root.txt'), copy);
  assert.equal(runLauncher(s, ['version']).stdout.trim(), '0.1.0');
});

test('the launcher fails gently when the plugin folder is gone', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  qaid(['hook', 'session-start'], { env: s.env });
  fs.writeFileSync(path.join(s.stateDir, 'plugin-root.txt'), path.join(root, 'no-such-folder'));
  const line = runLauncher(s, ['statusline']);
  assert.equal(line.status, 0);
  assert.equal(line.stdout.trim(), 'AG ?');
  const cmd = runLauncher(s, ['usage']);
  assert.equal(cmd.status, 1);
  assert.match(cmd.stderr, /Start a new Claude Code session/);
});
