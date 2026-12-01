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

/** Dispatch and fix run in full mode unless a test names another. */
const run = (s, args) => {
  if (['dispatch', 'fix'].includes(args[0]) && !args.includes('--mode')) args = [...args, '--mode', 'full'];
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
  assert.equal(fixPrompts.length, 4, 'two rounds on the first model, two after moving up one model');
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
  assert.equal(r.json.status, 'failed');
  assert.match(r.json.error, /task id/);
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

const merge = (repo, branch) => git(repo, 'merge', '-q', '--no-ff', '-m', `Merging ${branch}`, branch);

test('reusing a task id after accept and merge starts fresh from the current branch and never reverts newer work', (t) => {
  const { s, repo, files } = setup(); t.after(s.cleanup);
  run(s, ['dispatch', ...files({ id: 't1', size: 'S' })]);
  fs.writeFileSync(path.join(s.home, 'msg.txt'), 'First change.');
  run(s, ['accept', '--id', 't1', '--message', path.join(s.home, 'msg.txt'), '--repo', repo]);
  merge(repo, 'qaid/t1');
  fs.writeFileSync(path.join(repo, 'user.txt'), 'newer work\n');
  git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', 'user work');
  const again = run(s, ['dispatch', ...files({ id: 't1', size: 'S' })]);
  assert.equal(again.json.status, 'ready', again.stdout + again.stderr);
  run(s, ['accept', '--id', 't1', '--message', path.join(s.home, 'msg.txt'), '--repo', repo]);
  assert.doesNotMatch(git(repo, 'diff', '--name-status', 'main', 'qaid/t1').stdout, /^D\tuser\.txt/m);
});

test('a task id whose accepted branch is not merged yet is refused, as JSON', (t) => {
  const { s, repo, files } = setup(); t.after(s.cleanup);
  run(s, ['dispatch', ...files({ id: 't1', size: 'S' })]);
  fs.writeFileSync(path.join(s.home, 'msg.txt'), 'First change.');
  run(s, ['accept', '--id', 't1', '--message', path.join(s.home, 'msg.txt'), '--repo', repo]);
  const again = run(s, ['dispatch', ...files({ id: 't1', size: 'S' })]);
  assert.equal(again.code, 1);
  assert.equal(again.json.status, 'failed');
  assert.match(again.json.error, /qaid\/t1 already exists/);
});

test('writes into the main checkout are reported by Gate 0', (t) => {
  const { s, repo, files } = setup({ FAKE_AGY_TASK: 'main-write' }); t.after(s.cleanup);
  s.env.FAKE_AGY_MAIN_FILE = path.join(repo, 'a.txt');
  const r = run(s, ['dispatch', ...files({ id: 't1', size: 'S' })]);
  assert.notEqual(r.json.status, 'ready');
  assert.ok(r.json.gate0.problems.some((p) => /changed files in the main checkout: a\.txt/.test(p)), JSON.stringify(r.json.gate0));
});

test('commit signing settings do not break the work-in-progress snapshots', (t) => {
  const { s, repo, files } = setup(); t.after(s.cleanup);
  git(repo, 'config', 'commit.gpgsign', 'true');
  git(repo, 'config', 'gpg.program', 'false');
  const r = run(s, ['dispatch', ...files({ id: 't1', size: 'S' })]);
  assert.equal(r.json.status, 'ready', r.stdout + r.stderr);
});

test('every failure prints one JSON result, and discard works without a saved task', (t) => {
  const { s, repo, files } = setup(); t.after(s.cleanup);
  const notRepo = run(s, ['dispatch', ...files({ id: 't1', size: 'S' }).slice(0, 4), '--repo', s.home]);
  assert.equal(notRepo.code, 1);
  assert.equal(notRepo.json.status, 'failed');
  run(s, ['dispatch', ...files({ id: 't2', size: 'S' })]);
  const taskFile = fs.readdirSync(path.join(s.home, '.qaid', 'worktrees')).map((d) => path.join(s.home, '.qaid', 'worktrees', d, 't2.task.json')).find((f) => fs.existsSync(f));
  fs.rmSync(taskFile);
  const gone = run(s, ['discard', '--id', 't2', '--repo', repo]);
  assert.equal(gone.code, 0, gone.stdout + gone.stderr);
  assert.equal(git(repo, 'branch', '--list', 'qaid/t2').stdout.trim(), '');
});

test('a blocked implementer goes straight to Claude with its reason, and the result carries its report', (t) => {
  const { s, files } = setup({ FAKE_AGY_TASK: 'blocked' }); t.after(s.cleanup);
  const r = run(s, ['dispatch', ...files({ id: 't1', size: 'S' })]);
  assert.equal(r.json.status, 'needs-claude');
  assert.equal(r.json.rounds, 0);
  assert.equal(r.json.report.status, 'blocked');
  assert.ok(r.json.notes.some((n) => /API key is missing/.test(n)));
});

test('the reviewer never is the implementer and comes from the other quota group when it can', (t) => {
  const { s, files } = setup(); t.after(s.cleanup);
  const r = run(s, ['dispatch', ...files({ id: 't1', size: 'S', model: 'claude-opus-5-5-high' })]);
  assert.equal(r.json.model, 'claude-opus-5-5-high');
  assert.equal(r.json.review.model, 'gemini-4-carbon-high');
});

test('after the fix rounds the task moves up one model before it goes to Claude, and the reviewer cost is recorded', (t) => {
  const { s, files } = setup({ FAKE_AGY_VERDICT: 'changes' }); t.after(s.cleanup);
  const r = run(s, ['dispatch', ...files({ id: 't1', size: 'S' })]);
  assert.equal(r.json.status, 'needs-claude');
  assert.deepEqual(r.json.attempts.map((a) => a.model), ['gemini-4-hydrogen-high', 'gemini-4-neon-medium']);
  const ledger = fs.readFileSync(path.join(s.stateDir, 'ledger.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.ok(ledger.some((l) => l.role === 'reviewer' && l.model === 'claude-opus-5-5-high'));
});

test('the result carries the task base for Gate 2 diffs, and a Claude fix is recorded as a fix', (t) => {
  const { s, repo, files } = setup(); t.after(s.cleanup);
  const head = git(repo, 'rev-parse', 'HEAD').stdout.trim();
  const r = run(s, ['dispatch', ...files({ id: 't1', size: 'S' })]);
  assert.equal(r.json.base, head);
  fs.writeFileSync(path.join(s.home, 'notes.md'), 'x');
  run(s, ['fix', '--id', 't1', '--notes', path.join(s.home, 'notes.md'), '--repo', repo]);
  const ledger = fs.readFileSync(path.join(s.stateDir, 'ledger.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.equal(ledger.filter((l) => l.role === 'implementer').at(-1).phase, 'fix');
});

test('a dispatch that ran while another was running is marked as overlapping', (t) => {
  const { s, files } = setup(); t.after(s.cleanup);
  fs.mkdirSync(path.join(s.stateDir, 'running'), { recursive: true });
  fs.writeFileSync(path.join(s.stateDir, 'running', 'other.json'), JSON.stringify({ pid: 1, start: new Date().toISOString() }));
  run(s, ['dispatch', ...files({ id: 't1', size: 'S' })]);
  const ledger = fs.readFileSync(path.join(s.stateDir, 'ledger.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.equal(ledger.find((l) => l.role === 'implementer').overlap, true);
  assert.deepEqual(fs.readdirSync(path.join(s.stateDir, 'running')), ['other.json'], 'its own marker is removed');
});
