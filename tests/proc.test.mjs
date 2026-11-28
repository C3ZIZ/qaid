import test from 'node:test';
import assert from 'node:assert/strict';
import { runCommand, runShell } from '../plugins/qaid/lib/proc.mjs';

test('runCommand captures output and the exit code', async () => {
  const r = await runCommand([process.execPath, '-e'], ['process.stdout.write("hi"); process.exit(3)']);
  assert.equal(r.code, 3);
  assert.equal(r.stdout, 'hi');
  assert.equal(r.timedOut, false);
});

test('runCommand passes input on stdin', async () => {
  const r = await runCommand([process.execPath, '-e', 'process.stdin.pipe(process.stdout)'], [], { input: 'abc' });
  assert.equal(r.stdout, 'abc');
});

test('runCommand stops a program that runs too long', async () => {
  const started = Date.now();
  const r = await runCommand([process.execPath, '-e', 'setTimeout(() => {}, 10000)'], [], { timeoutMs: 300 });
  assert.equal(r.timedOut, true);
  assert.ok(Date.now() - started < 5000);
});

test('runCommand reports a missing program without throwing', async () => {
  const r = await runCommand(['definitely-not-a-real-program-qaid'], []);
  assert.equal(r.code, null);
  assert.ok(r.error);
});

test('runShell runs a shell command line', async () => {
  const r = await runShell('echo hello');
  assert.equal(r.stdout.trim(), 'hello');
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { shellFor } from '../plugins/qaid/lib/proc.mjs';
import { waitFor } from './helpers.mjs';

test('runShell stops the whole command tree when it runs too long', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qaid-proc-'));
  const pidFile = path.join(dir, 'pid');
  const script = path.join(dir, 'grandchild.mjs');
  fs.writeFileSync(script, `import fs from 'node:fs';\nfs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));\nsetTimeout(() => {}, 15000);\n`);
  const r = await runShell(`"${process.execPath}" "${script}" && echo done`, { timeoutMs: 1500 });
  assert.equal(r.timedOut, true);
  assert.ok(await waitFor(() => fs.existsSync(pidFile), 3000), 'the grandchild started');
  const pid = Number(fs.readFileSync(pidFile, 'utf8'));
  const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  assert.ok(await waitFor(() => !alive(), 4000), 'the grandchild was stopped');
});

test('on Windows the user status line runs in Git Bash when it exists', () => {
  assert.equal(shellFor('win32', { CLAUDE_CODE_GIT_BASH_PATH: 'D:\\Git\\bin\\bash.exe' }, () => true), 'D:\\Git\\bin\\bash.exe');
  assert.equal(shellFor('win32', {}, (p) => p === 'C:\\Program Files\\Git\\bin\\bash.exe'), 'C:\\Program Files\\Git\\bin\\bash.exe');
  assert.equal(shellFor('win32', {}, () => false), null);
  assert.equal(shellFor('darwin', {}, () => true), null);
});
