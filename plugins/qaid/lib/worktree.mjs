import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { homeDir } from './platform.mjs';

function git(cwd, args, { allowFail = false } = {}) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (r.error) throw new Error('git is not installed');
  if (r.status !== 0 && !allowFail) throw new Error(`git ${args.join(' ')} failed: ${(r.stderr || r.stdout).trim().split('\n')[0]}`);
  // Only trailing whitespace is trimmed: a leading space is part of git status output.
  return { ok: r.status === 0, out: (r.stdout ?? '').trimEnd() };
}

/** Task ids become branch and folder names, so they stay short and plain. */
export function validTaskId(id) {
  return typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(id);
}

export function repoRoot(dir) {
  const r = git(dir, ['rev-parse', '--show-toplevel'], { allowFail: true });
  if (!r.ok) throw new Error(`${dir} is not inside a git repository`);
  return path.resolve(r.out);
}

/**
 * Worktrees stay outside ~/.claude: the guard keeps that folder read-only for Antigravity,
 * and a task must be free to write in its own worktree.
 */
export function worktreesDir(env = process.env) {
  return env.QAID_WORKTREES || path.join(homeDir(env), '.qaid', 'worktrees');
}

export function taskPaths(env, repo, id) {
  const key = crypto.createHash('sha1').update(path.resolve(repo)).digest('hex').slice(0, 10);
  return { dir: path.join(worktreesDir(env), `${path.basename(repo)}-${key}`, id), branch: `qaid/${id}` };
}

/** A worktree and branch for the task, outside the repository. An existing one is reused with its work. */
export function createWorktree({ env = process.env, repo, id, base: savedBase }) {
  if (!validTaskId(id)) throw new Error(`task id "${id}" must be 1-40 lowercase letters, digits or dashes`);
  const root = repoRoot(repo);
  const { dir, branch } = taskPaths(env, root, id);
  if (fs.existsSync(path.join(dir, '.git'))) {
    const base = savedBase ?? git(root, ['merge-base', 'HEAD', branch]).out;
    return { dir, branch, base, reused: true };
  }
  git(root, ['worktree', 'prune'], { allowFail: true });
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const base = git(root, ['rev-parse', 'HEAD']).out;
  const exists = git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], { allowFail: true }).ok;
  if (exists) {
    // An earlier task with this id left its branch. Reuse the name only when that work is already merged.
    const merged = git(root, ['merge-base', '--is-ancestor', branch, 'HEAD'], { allowFail: true }).ok;
    if (!merged) throw new Error(`the branch ${branch} already exists with work that is not in the current branch. Merge it, or choose another task id`);
    git(root, ['worktree', 'add', '-q', '-B', branch, dir, base]);
  } else {
    git(root, ['worktree', 'add', '-q', '-b', branch, dir, base]);
  }
  return { dir, branch, base, reused: false };
}

/** Every changed path in the worktree, tracked or new, relative to the task's base commit. */
export function changedFiles(dir, base) {
  git(dir, ['add', '-A']);
  const out = git(dir, ['diff', '--cached', '--no-renames', '--name-only', base]).out;
  return out ? out.split('\n').map((s) => s.trim()).filter(Boolean).sort() : [];
}

export function diffText(dir, base) {
  git(dir, ['add', '-A']);
  return git(dir, ['diff', '--cached', '--no-renames', base]).out;
}

/** A work-in-progress commit of everything, so the work can be restored exactly. */
export function snapshot(dir) {
  git(dir, ['add', '-A']);
  if (git(dir, ['diff', '--cached', '--quiet'], { allowFail: true }).ok) return git(dir, ['rev-parse', 'HEAD']).out;
  git(dir, ['-c', 'user.name=Qaid', '-c', 'user.email=qaid@localhost', '-c', 'commit.gpgsign=false', 'commit', '-q', '--no-verify', '-m', 'qaid: work in progress']);
  return git(dir, ['rev-parse', 'HEAD']).out;
}

export function restoreTo(dir, sha) {
  git(dir, ['reset', '-q', '--hard', sha]);
  git(dir, ['clean', '-q', '-fd']);
}

/** All task work as one commit on the task branch, with Claude's message, by the user's git identity. */
export function squash(dir, base, message) {
  git(dir, ['add', '-A']);
  git(dir, ['reset', '-q', '--soft', base]);
  git(dir, ['commit', '-q', '--no-verify', '-m', message]);
}

/** The main checkout's state, to tell afterwards whether an agent changed files there. */
export function mainStatus(root) {
  return git(root, ['status', '--porcelain=v1', '--untracked-files=all']).out;
}

/** Paths changed in the main checkout since `before`. */
export function newChanges(before, after) {
  const seen = new Set(String(before ?? '').split('\n'));
  return String(after ?? '').split('\n').filter((l) => l && !seen.has(l)).map((l) => l.slice(3).trim()).sort();
}

export function headOf(dir) {
  return git(dir, ['rev-parse', 'HEAD']).out;
}

export function removeWorktree({ repo, dir, branch, keepBranch = false }) {
  const root = repoRoot(repo);
  git(root, ['worktree', 'remove', '--force', dir], { allowFail: true });
  git(root, ['worktree', 'prune'], { allowFail: true });
  if (!keepBranch) git(root, ['branch', '-D', branch], { allowFail: true });
}
