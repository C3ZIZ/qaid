import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { sandbox, qaid, agyCalls, pluginDir, root, pluginVersion } from './helpers.mjs';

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
  assert.equal(runLauncher(s, ['version']).stdout.trim(), pluginVersion());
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

const runLauncherWith = (s, args, input) => spawnSync(process.execPath, [launcher(s), ...args], { env: s.env, encoding: 'utf8', input });
const settingsFile = (s) => path.join(s.configDir, 'settings.json');
const goneRoot = (s) => fs.writeFileSync(path.join(s.stateDir, 'plugin-root.txt'), path.join(root, 'no-such-folder'));

test("when the plugin folder is gone, the user's own status line still shows", (t) => {
  const s = sandbox(); t.after(s.cleanup);
  fs.mkdirSync(s.configDir, { recursive: true });
  fs.writeFileSync(settingsFile(s), JSON.stringify({ statusLine: { type: 'command', command: 'echo mine' } }));
  qaid(['statusline', 'install'], { env: s.env });
  goneRoot(s);
  const r = runLauncherWith(s, ['statusline'], '{}');
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), 'mine │ AG ?');
});

test("when the plugin folder is gone, removing the status line still restores the user's", (t) => {
  const s = sandbox(); t.after(s.cleanup);
  fs.mkdirSync(s.configDir, { recursive: true });
  fs.writeFileSync(settingsFile(s), JSON.stringify({ theme: 'dark', statusLine: { type: 'command', command: 'echo mine' } }));
  qaid(['statusline', 'install'], { env: s.env });
  goneRoot(s);
  const r = runLauncherWith(s, ['statusline', 'uninstall']);
  assert.equal(r.status, 0, r.stderr);
  const settings = JSON.parse(fs.readFileSync(settingsFile(s), 'utf8'));
  assert.deepEqual(settings.statusLine, { type: 'command', command: 'echo mine' });
  assert.equal(settings.theme, 'dark');
});

test('a half-deleted plugin folder still prints AG ? in the status line', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  qaid(['hook', 'session-start'], { env: s.env });
  const copy = path.join(s.home, 'plugin-broken');
  fs.cpSync(pluginDir, copy, { recursive: true });
  fs.rmSync(path.join(copy, 'lib', 'format.mjs'));
  fs.writeFileSync(path.join(s.stateDir, 'plugin-root.txt'), copy);
  const r = runLauncherWith(s, ['statusline'], '{}');
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), 'AG ?');
});

test('the not-set-up message also covers a removed plugin', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  qaid(['hook', 'session-start'], { env: s.env });
  goneRoot(s);
  assert.match(runLauncherWith(s, ['usage']).stderr, /removed the Qaid plugin/);
});

test('the hook does not wait on agy again within a minute of a failed attempt', (t) => {
  const s = sandbox({ FAKE_AGY_MODE: 'slow' }); t.after(s.cleanup);
  fs.mkdirSync(s.stateDir, { recursive: true });
  const old = new Date(Date.now() - 10 * 60_000).toISOString();
  fs.writeFileSync(path.join(s.stateDir, 'quota-cache.json'), JSON.stringify({ schemaVersion: 1, mode: 'unknown', readAt: old, lastAttemptAt: new Date().toISOString(), groups: [], lastError: { at: new Date().toISOString(), message: 'agy did not answer /usage in time' } }));
  const started = Date.now();
  const r = qaid(['hook', 'session-start'], { env: s.env });
  assert.equal(r.code, 0);
  assert.ok(Date.now() - started < 5000, 'returned without waiting on agy');
  assert.equal(agyCalls(s.logFile).length, 0);
});
