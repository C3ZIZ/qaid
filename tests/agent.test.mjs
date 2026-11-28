import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox, fakeAgy, qaid, agyCalls } from './helpers.mjs';
import { runAgent, schemaPath } from '../plugins/qaid/lib/agent.mjs';
import { guardDecision, installGuard, removeGuard, guardDir } from '../plugins/qaid/lib/guard.mjs';
import { appendLedger, readLedger, estimate } from '../plugins/qaid/lib/ledger.mjs';

const agy = { command: [process.execPath, fakeAgy] };

test('runAgent sends the brief on stdin and reads the structured report', async (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const r = await runAgent({ agy, model: 'gemini-4-neon-high', prompt: 'do it', cwd: s.home, env: s.env, timeoutMs: 20_000, schemaFile: schemaPath('report') });
  assert.equal(r.ok, true);
  assert.equal(r.report.status, 'done');
  assert.ok(fs.existsSync(path.join(s.home, 'fake-change.txt')));
  const call = agyCalls(s.logFile).at(-1);
  assert.ok(!call.includes('-p'), 'the brief is not passed with -p');
  assert.deepEqual(call.slice(0, 2), ['--model', 'gemini-4-neon-high']);
  assert.ok(call.includes('--json-schema'));
});

test('runAgent tells quota errors and crashes apart, and resumes a conversation', async (t) => {
  const s = sandbox({ FAKE_AGY_QUOTA_MODELS: 'gemini-4-neon-high' }); t.after(s.cleanup);
  const quota = await runAgent({ agy, model: 'gemini-4-neon-high', prompt: 'x', cwd: s.home, env: s.env, timeoutMs: 20_000 });
  assert.equal(quota.kind, 'quota');
  const crash = await runAgent({ agy, model: 'gemini-4-carbon-high', prompt: 'x', cwd: s.home, env: { ...s.env, FAKE_AGY_TASK: 'crash' }, timeoutMs: 20_000 });
  assert.equal(crash.kind, 'crash');
  await runAgent({ agy, model: 'gemini-4-carbon-high', prompt: 'x', cwd: s.home, env: s.env, timeoutMs: 20_000, conversationId: 'conv-9' });
  const call = agyCalls(s.logFile).at(-1);
  assert.equal(call[call.indexOf('--conversation') + 1], 'conv-9');
});

test('the guard denies writes into Claude and ~/.agents during dispatches only', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const env = { ...s.env, QAID_DISPATCH: '1' };
  const write = (p) => ({ toolCall: { name: 'write_file', args: { Path: p, Content: 'x' } } });
  assert.equal(guardDecision(write(path.join(s.configDir, 'skills', 'x', 'SKILL.md')), env).decision, 'deny');
  assert.equal(guardDecision(write(path.join(s.home, '.agents', 'skills', 'x')), env).decision, 'deny');
  assert.equal(guardDecision(write(path.join(s.home, 'project', 'a.js')), env), null);
  assert.equal(guardDecision({ toolCall: { name: 'read_file', args: { Path: path.join(s.configDir, 'skills', 'x') } } }, env), null);
  assert.equal(guardDecision({ toolCall: { name: 'run_command', args: { CommandLine: `rm -rf ${s.configDir}/skills` } } }, env).decision, 'deny');
  assert.equal(guardDecision({ toolCall: { name: 'run_command', args: { CommandLine: 'rm -rf ~/.claude/skills' } } }, env).decision, 'deny');
  assert.equal(guardDecision({ toolCall: { name: 'run_command', args: { CommandLine: `cat ${s.configDir}/skills/x/SKILL.md` } } }, env), null);
  assert.equal(guardDecision(write(path.join(s.configDir, 'skills', 'x')), s.env), null, 'outside dispatches the guard stays out of the way');
});

test('qaid guard reads a hook payload and prints a decision or nothing', (t) => {
  const s = sandbox({ QAID_DISPATCH: '1' }); t.after(s.cleanup);
  const deny = qaid(['guard'], { env: s.env, input: JSON.stringify({ toolCall: { name: 'write_file', args: { Path: path.join(s.configDir, 'x') } } }) });
  assert.equal(JSON.parse(deny.stdout).decision, 'deny');
  const quiet = qaid(['guard'], { env: s.env, input: JSON.stringify({ toolCall: { name: 'write_file', args: { Path: path.join(s.home, 'ok.txt') } } }) });
  assert.equal(quiet.stdout.trim(), '');
  assert.equal(qaid(['guard'], { env: s.env, input: 'not json' }).code, 0);
});

test('installGuard writes a named PreToolUse hook as an Antigravity plugin, and removeGuard takes it away', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  installGuard(s.env);
  const hooks = JSON.parse(fs.readFileSync(path.join(guardDir(s.env), 'hooks.json'), 'utf8'));
  assert.match(hooks['qaid-guard'].PreToolUse[0].hooks[0].command, /qaid[\\/]+bin[\\/]+qaid\.mjs" guard$/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(guardDir(s.env), 'plugin.json'), 'utf8')).name, 'qaid-guard');
  removeGuard(s.env);
  assert.equal(fs.existsSync(guardDir(s.env)), false);
});

test('the ledger gives a median cost once a model and size have three records', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  for (const used of [0.02, 0.05, 0.03]) appendLedger(s.stateDir, { model: 'm', size: 'M', used5h: used });
  appendLedger(s.stateDir, { model: 'm', size: 'M', used5h: 0.9, overlap: true });
  assert.equal(readLedger(s.stateDir).length, 4);
  assert.equal(estimate(readLedger(s.stateDir), 'm', 'M'), 0.03);
  assert.equal(estimate(readLedger(s.stateDir), 'm', 'S'), null);
});

test('the guard checks working folders, relative paths, cd tricks and case, and allows harmless reads', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const env = { ...s.env, QAID_DISPATCH: '1' };
  const cmd = (CommandLine, extra = {}) => ({ toolCall: { name: 'run_command', args: { CommandLine, ...extra } }, cwd: path.join(s.home, 'work') });
  assert.equal(guardDecision(cmd('rm -rf skills', { Cwd: s.configDir }), env)?.decision, 'deny');
  assert.equal(guardDecision(cmd('cd ~ && rm -rf .claude/skills'), env)?.decision, 'deny');
  assert.equal(guardDecision(cmd(`python3 -c "open('${s.configDir}/x','w')"`), env)?.decision, 'deny');
  assert.equal(guardDecision(cmd('ls ~/.claude/skills 2>/dev/null'), env), null);
  assert.equal(guardDecision(cmd('cat ~/.claude/skills/x/SKILL.md && git status'), env), null);
  const write = (args) => ({ toolCall: { name: 'write_file', args }, cwd: path.join(s.home, 'work') });
  assert.equal(guardDecision(write({ Path: path.join(s.home, 'work', 'notes.md'), Content: '~/.claude/skills is read-only' }), env), null);
  assert.equal(guardDecision(write({ Path: '../.claude/x' }), env)?.decision, 'deny');
  assert.equal(guardDecision(write({ Path: path.join(s.home, '.ssh', 'id_ed25519') }), env)?.decision, 'deny');
  if (process.platform === 'darwin' || process.platform === 'win32') {
    assert.equal(guardDecision(write({ Path: path.join(s.home, '.Claude', 'x') }), env)?.decision, 'deny');
  }
});

test('writes into the main checkout outside the task worktree are denied', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const repo = path.join(s.home, 'project');
  const env = { ...s.env, QAID_DISPATCH: '1', QAID_REPO: repo, QAID_WORKTREE: path.join(s.home, '.qaid', 'worktrees', 'p', 't1') };
  assert.equal(guardDecision({ toolCall: { name: 'write_file', args: { Path: path.join(repo, 'a.txt') } } }, env)?.decision, 'deny');
  assert.equal(guardDecision({ toolCall: { name: 'write_file', args: { Path: path.join(env.QAID_WORKTREE, 'a.txt') } } }, env), null);
});
