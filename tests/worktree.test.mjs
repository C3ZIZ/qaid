import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { sandbox } from './helpers.mjs';
import { validTaskId, createWorktree, snapshot, restoreTo, changedFiles, diffText, squash, removeWorktree, repoRoot } from '../plugins/qaid/lib/worktree.mjs';
import { gate0, globMatch } from '../plugins/qaid/lib/gates.mjs';

const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });

function makeRepo(s) {
  const repo = path.join(s.home, 'project');
  fs.mkdirSync(repo, { recursive: true });
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 'test@example.com');
  git(repo, 'config', 'user.name', 'Test');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'init');
  return repo;
}

test('task ids are short, plain and safe', () => {
  for (const ok of ['t1', 'task-2', 'add-config-loader']) assert.equal(validTaskId(ok), true, ok);
  for (const bad of ['', '../x', 'a b', 'a/b', '-x', 'x'.repeat(50), 'UPPER?']) assert.equal(validTaskId(bad), false, bad);
});

test('a task worktree lives outside the repository on its own branch, and is reused', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const repo = makeRepo(s);
  const w = createWorktree({ env: s.env, repo, id: 't1' });
  assert.equal(w.branch, 'qaid/t1');
  assert.ok(path.relative(repo, w.dir).startsWith('..'), 'outside the repo');
  assert.ok(fs.existsSync(path.join(w.dir, 'a.txt')));
  assert.equal(git(repo, 'status', '--porcelain').stdout, '', 'the main checkout is untouched');
  fs.writeFileSync(path.join(w.dir, 'b.txt'), 'partial work\n');
  const again = createWorktree({ env: s.env, repo, id: 't1' });
  assert.equal(again.reused, true);
  assert.ok(fs.existsSync(path.join(again.dir, 'b.txt')), 'partial work is kept');
});

test('changes, diffs, snapshots and squash work on the task branch only', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const repo = makeRepo(s);
  const w = createWorktree({ env: s.env, repo, id: 't2' });
  fs.writeFileSync(path.join(w.dir, 'a.txt'), 'two\n');
  fs.writeFileSync(path.join(w.dir, 'new.txt'), 'new\n');
  assert.deepEqual(changedFiles(w.dir, w.base), ['a.txt', 'new.txt']);
  assert.match(diffText(w.dir, w.base), /\+two/);
  const sha = snapshot(w.dir);
  fs.writeFileSync(path.join(w.dir, 'a.txt'), 'reviewer touched this\n');
  fs.writeFileSync(path.join(w.dir, 'stray.txt'), 'x\n');
  restoreTo(w.dir, sha);
  assert.equal(fs.readFileSync(path.join(w.dir, 'a.txt'), 'utf8'), 'two\n');
  assert.equal(fs.existsSync(path.join(w.dir, 'stray.txt')), false);
  squash(w.dir, w.base, 'Adds the new file.');
  assert.equal(git(w.dir, 'rev-list', '--count', `${w.base}..HEAD`).stdout.trim(), '1');
  assert.equal(git(repo, 'rev-parse', 'main').stdout.trim(), w.base, 'main did not move');
  removeWorktree({ repo, dir: w.dir, branch: w.branch });
  assert.equal(fs.existsSync(w.dir), false);
});

test('repoRoot refuses a folder that is not a git repository', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  assert.throws(() => repoRoot(s.home), /not inside a git repository/);
});

test('globs match paths with ** and *', () => {
  assert.equal(globMatch('src/**', 'src/a/b.js'), true);
  assert.equal(globMatch('src/*.js', 'src/a.js'), true);
  assert.equal(globMatch('src/*.js', 'src/a/b.js'), false);
  assert.equal(globMatch('README.md', 'README.md'), true);
});

test('Gate 0 runs the checks and reports failures, empty changes and files outside the allowed paths', async (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const repo = makeRepo(s);
  const w = createWorktree({ env: s.env, repo, id: 't3' });
  const empty = await gate0({ dir: w.dir, base: w.base, checks: [], allow: [], env: s.env });
  assert.deepEqual(empty.problems, ['the task changed no files']);
  fs.mkdirSync(path.join(w.dir, 'src'));
  fs.writeFileSync(path.join(w.dir, 'src', 'x.js'), 'x\n');
  fs.writeFileSync(path.join(w.dir, 'other.txt'), 'x\n');
  const node = `"${process.execPath}"`;
  const r = await gate0({ dir: w.dir, base: w.base, checks: [`${node} -e "process.exit(0)"`, `${node} -e "console.log('boom'); process.exit(1)"`], allow: ['src/**'], env: s.env });
  assert.equal(r.ok, false);
  assert.deepEqual(r.checks.map((c) => c.ok), [true, false]);
  assert.match(r.checks[1].output, /boom/);
  assert.deepEqual(r.problems, [`check failed: ${node} -e "console.log('boom'); process.exit(1)"`, 'changed files outside the allowed paths: other.txt']);
});

test('task worktrees live outside ~/.claude, so the guard never blocks the task itself', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const repo = makeRepo(s);
  const w = createWorktree({ env: s.env, repo, id: 't9' });
  assert.ok(path.relative(s.configDir, w.dir).startsWith('..'), `${w.dir} is outside ${s.configDir}`);
  assert.ok(w.dir.startsWith(path.join(s.home, '.qaid', 'worktrees')));
});

test('a rename out of the allowed paths is reported as both paths', async (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const repo = makeRepo(s);
  fs.mkdirSync(path.join(repo, 'lib'));
  fs.writeFileSync(path.join(repo, 'lib', 'config.js'), 'x\n'.repeat(20));
  git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', 'lib');
  const w = createWorktree({ env: s.env, repo, id: 't8' });
  fs.mkdirSync(path.join(w.dir, 'src'));
  fs.renameSync(path.join(w.dir, 'lib', 'config.js'), path.join(w.dir, 'src', 'config.js'));
  const r = await gate0({ dir: w.dir, base: w.base, allow: ['src/**'], env: s.env });
  assert.deepEqual(r.files, ['lib/config.js', 'src/config.js']);
  assert.ok(r.problems.includes('changed files outside the allowed paths: lib/config.js'));
});
