import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { sandbox, qaid, agyCalls } from './helpers.mjs';

const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });

function setup(extra = {}) {
  const s = sandbox({ FAKE_AGY_PROMPT_LOG: '', ...extra });
  s.env.FAKE_AGY_PROMPT_LOG = path.join(s.home, 'prompts.jsonl');
  const repo = path.join(s.home, 'project');
  fs.mkdirSync(repo, { recursive: true });
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 'test@example.com');
  git(repo, 'config', 'user.name', 'Test');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'init');
  const files = (task, brief = 'Change something.') => {
    fs.writeFileSync(path.join(s.home, 'task.json'), JSON.stringify(task));
    fs.writeFileSync(path.join(s.home, 'brief.md'), brief);
    return ['--task', path.join(s.home, 'task.json'), '--brief', path.join(s.home, 'brief.md'), '--repo', repo];
  };
  const prompts = () => fs.existsSync(s.env.FAKE_AGY_PROMPT_LOG) ? fs.readFileSync(s.env.FAKE_AGY_PROMPT_LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  return { s, repo, files, prompts };
}

const run = (s, args) => {
  const r = qaid(args, { env: s.env });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* shown in the assertion */ }
  return { ...r, json };
};

test('a dispatched task runs on the routed model in its worktree, passes both gates and is ready for Claude', (t) => {
  const { s, repo, files, prompts } = setup(); t.after(s.cleanup);
  const r = run(s, ['dispatch', ...files({ id: 't1', size: 'M', risk: 'low', kind: 'feature', checks: [`"${process.execPath}" -e "process.exit(0)"`] })]);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(r.json.status, 'ready');
  assert.equal(r.json.model, 'gemini-4-neon-high');
  assert.equal(r.json.review.verdict, 'approve');
  assert.equal(r.json.review.model, 'claude-opus-5-5-high');
  assert.deepEqual(r.json.files, ['fake-change.txt']);
  assert.ok(fs.existsSync(path.join(r.json.worktree, 'fake-change.txt')));
  assert.equal(git(repo, 'status', '--porcelain').stdout, '', 'the main checkout is untouched');
  assert.match(prompts()[0].prompt, /Change something\./);
  assert.match(prompts()[1].prompt, /QAID-REVIEW/);
});

test('a quota error moves the task to the next model in the same worktree', (t) => {
  const { s, files } = setup({ FAKE_AGY_QUOTA_MODELS: 'gemini-4-neon-high' }); t.after(s.cleanup);
  const r = run(s, ['dispatch', ...files({ id: 't2', size: 'M' })]);
  assert.equal(r.json.status, 'ready', r.stdout);
  assert.equal(r.json.model, 'claude-sonnet-5-5-high');
  assert.deepEqual(r.json.attempts.map((a) => [a.model, a.outcome]), [['gemini-4-neon-high', 'quota'], ['claude-sonnet-5-5-high', 'done']]);
});

test('review issues go back to the same conversation, up to two rounds, then the task needs Claude', (t) => {
  const { s, files, prompts } = setup({ FAKE_AGY_VERDICT: 'changes' }); t.after(s.cleanup);
  const r = run(s, ['dispatch', ...files({ id: 't3', size: 'S' })]);
  assert.equal(r.json.status, 'needs-claude', r.stdout);
  assert.equal(r.json.rounds, 2);
  const fixPrompts = prompts().filter((p) => p.prompt.includes('The reviewer asked for these changes'));
  assert.equal(fixPrompts.length, 2);
  const calls = agyCalls(s.logFile).filter((c) => c.includes('--conversation'));
  assert.ok(calls.length >= 2, 'fixes resume the implementer conversation');
});

test('a task that changes nothing fails Gate 0 and is reported, not reviewed', (t) => {
  const { s, files, prompts } = setup({ FAKE_AGY_TASK: 'nothing' }); t.after(s.cleanup);
  const r = run(s, ['dispatch', ...files({ id: 't4', size: 'S' })]);
  assert.equal(r.json.status, 'needs-claude');
  assert.ok(r.json.gate0.problems.includes('the task changed no files'));
  assert.ok(!prompts().some((p) => p.prompt.includes('QAID-REVIEW')), 'no review of nothing');
});

test('with every model out of quota the task falls back to Claude', (t) => {
  const { s, files } = setup({ FAKE_AGY_QUOTA_MODELS: 'gemini-4-hydrogen-high,gemini-4-neon-medium,claude-sonnet-5-5-high' }); t.after(s.cleanup);
  const r = run(s, ['dispatch', ...files({ id: 't5', size: 'S' })]);
  assert.equal(r.json.status, 'fallback', r.stdout);
  assert.match(r.json.notes.join(' '), /Claude subagent/);
});

test('fix sends Claude\'s notes to the same conversation, and accept squashes the work into one commit', (t) => {
  const { s, repo, files, prompts } = setup(); t.after(s.cleanup);
  const first = run(s, ['dispatch', ...files({ id: 't6', size: 'S' })]);
  fs.writeFileSync(path.join(s.home, 'notes.md'), 'Please also handle the empty case.');
  const fixed = run(s, ['fix', '--id', 't6', '--notes', path.join(s.home, 'notes.md'), '--repo', repo]);
  assert.equal(fixed.json.status, 'ready', fixed.stdout);
  assert.match(prompts().find((p) => p.prompt.includes('empty case')).prompt, /Claude reviewed your work/);
  fs.writeFileSync(path.join(s.home, 'msg.txt'), 'Adds the change.');
  const accepted = run(s, ['accept', '--id', 't6', '--message', path.join(s.home, 'msg.txt'), '--repo', repo]);
  assert.equal(accepted.json.branch, 'qaid/t6');
  assert.equal(git(repo, 'log', '-1', '--format=%s', 'qaid/t6').stdout.trim(), 'Adds the change.');
  assert.equal(git(repo, 'rev-list', '--count', 'main..qaid/t6').stdout.trim(), '1');
  assert.equal(first.json.worktree, fixed.json.worktree);
});

test('a reviewer that edits files is undone, and the work under review stays exact', (t) => {
  const { s, files } = setup({ FAKE_AGY_REVIEW_WRITES: '1' }); t.after(s.cleanup);
  const r = run(s, ['dispatch', ...files({ id: 't7', size: 'S' })]);
  assert.equal(fs.readFileSync(path.join(r.json.worktree, 'fake-change.txt'), 'utf8'), 'gemini-4-hydrogen-high\n');
  assert.equal(fs.existsSync(path.join(r.json.worktree, 'reviewer-was-here.txt')), false);
  assert.ok(r.json.notes.some((n) => /reviewer changed files/.test(n)));
});

test('odd task ids are refused before anything runs', (t) => {
  const { s, files } = setup(); t.after(s.cleanup);
  const r = run(s, ['dispatch', ...files({ id: '../evil', size: 'S' })]);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /task id/);
  assert.equal(agyCalls(s.logFile).filter((c) => c.includes('--model')).length, 0);
});

test('route and preflight print JSON for Claude', (t) => {
  const { s } = setup(); t.after(s.cleanup);
  fs.writeFileSync(path.join(s.home, 'task.json'), JSON.stringify({ id: 'x', size: 'L' }));
  const routed = run(s, ['route', '--task', path.join(s.home, 'task.json')]);
  assert.equal(routed.json.model, 'claude-sonnet-5-5-high', routed.stdout);
  const pre = run(s, ['preflight']);
  assert.equal(pre.json.agy, true);
  assert.ok(pre.json.models > 0);
});
