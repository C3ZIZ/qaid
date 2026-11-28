import test from 'node:test';
import assert from 'node:assert/strict';
import { runCommand, runShell } from '../plugins/claude-leader/lib/proc.mjs';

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
