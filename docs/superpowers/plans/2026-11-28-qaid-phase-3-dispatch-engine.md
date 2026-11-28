# Qaid, Phase 3: dispatch engine — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `qaid dispatch` sends one task to the Antigravity model that fits it, in its own git worktree. It then runs the project checks (Gate 0) and an Antigravity review (Gate 1), and fixes or moves up a model when a run fails, all within the quota reserves. It returns a short JSON result for Claude. `qaid fix`, `qaid accept` and `qaid discard` finish the task after Claude's own review (Gate 2, in phase 4).

**Architecture:**
- `lib/models.mjs` reads and caches `agy models` and maps each model to its quota group.
- `lib/router.mjs` picks a model from `config/routing.default.json` and the user's overrides.
- `lib/worktree.mjs` manages one worktree and branch per task, outside the repository.
- `lib/agent.mjs` runs `agy` with the brief on stdin and parses its JSON.
- `lib/gates.mjs` runs Gate 0, and `lib/review.mjs` runs Gate 1.
- `lib/guard.mjs` is an Antigravity hook that blocks writes into Claude's folders during dispatches.
- `lib/ledger.mjs` records the cost of each run.
- `lib/dispatch.mjs` ties these together. Task state lives in `stateDir()/tasks/`.

**Tech Stack:** Node.js 20+, no dependencies, git, `node:test`, the fake `agy`.

**Spec:** [docs/superpowers/specs/2026-11-28-qaid-design.md](../specs/2026-11-28-qaid-design.md), sections 8 and 9. Roadmap: [2026-11-28-qaid-roadmap.md](2026-11-28-qaid-roadmap.md).

## Probe results (spec §13, items 1, 2 and 4), 2026-11-28, `agy` 1.5.19

1. **Long briefs go in on stdin, with no `-p`:** `agy --model M --output-format json < brief.md`. `-p` takes the next word as the prompt, so it must not be used here.
2. **`--mode auto` is not available on every account** ("continuing in the default mode"). Dispatch does not pass it. Whether commands run without a prompt depends on the user's Antigravity permission settings. `config.json` key `dispatch.skipPermissions: true` adds `--dangerously-skip-permissions`, as spec section 11 describes.
3. **Write protection uses a `PreToolUse` hook**, because the syntax of permission grants is not documented. Hooks live in a named object (`{"qaid-guard": {"PreToolUse": [...]}}`). In headless runs a hook sees tool calls such as `write_file {"Path": "/abs/file", "Content": …}` and `run_command {"CommandLine": …}`, and can answer `{"decision": "deny", "reason": …}`. The hook ships as a small Antigravity plugin, `~/.gemini/config/plugins/qaid-guard`. It acts only when `QAID_DISPATCH=1` is set; otherwise it prints nothing and Antigravity carries on as usual.
4. **`--json-schema <file>` puts the parsed object in `structured_output`**, next to `status`, `conversation_id`, `response`, `num_turns` and `usage`.
5. **An unknown model exits with an error** and prints the available models. `agy models` prints one `id<TAB>display name` line per model, after a "Fetching…" line.

## Global Constraints

- Everything from the phase 1 and phase 2 Global Constraints still applies.
- The user's repository is changed only through `git worktree add`. Worktrees and task branches named `qaid/<task-id>` live outside the repository, in `stateDir()/worktrees/`.
- Nothing is committed on the user's current branch. `qaid accept` squashes a task branch into one commit, and Claude merges it.
- The guard never changes Antigravity's behaviour outside Qaid dispatches.
- A run's result is always one JSON object on stdout, because Claude reads it.
- Model choice follows the profile table and never uses a model missing from `agy models`, past its `retires` date, or in a quota group below the reserve.

## Review Focus

1. **The agent edits files outside the worktree**, for example the user's main checkout. Gate 0 must report every changed path outside the worktree it can see. The guard must block `~/.claude` and `~/.agents`.
2. **The reviewer edits files.** The implementer's work must be restored exactly, and the review must still count.
3. **A run ends with quota exhausted halfway through.** The worktree must keep the partial work, and the next model must continue in the same worktree.
4. **A task id with odd characters**, such as spaces, slashes or `..`. It must be refused before any git command runs.
5. **`qaid dispatch` for a task whose worktree already exists** (a second dispatch after an earlier crash). It must reuse the worktree, not fail or start from an empty one.

---

### Task 1: Models, routing table and router

**Files:**
- Create: `plugins/qaid/lib/models.mjs`, `plugins/qaid/lib/router.mjs`, `plugins/qaid/config/routing.default.json`
- Modify: `tests/fixtures/fake-agy.mjs` (`models`)
- Test: `tests/router.test.mjs`

**Interfaces:**
- Produces (`models.mjs`):
  - `parseModels(text) → { id, name }[]`
  - `currentModels({ agy, env, dir, maxAgeMs, now }) → Promise<{ id, name }[]>`
  - `groupOf(model, quotaGroups) → groupKey | null`
- Produces (`router.mjs`):
  - `loadRouting(env)`
  - `profileFor(task) → 'mechanical'|'small'|'feature'|'large'|'hard'|'reviewer'`
  - `route(task, { routing, models, quota, now, exclude }) → { profile, model, name, group, skipped } | { profile, model: null, skipped, wait: { model, until } | null }`
- A `task` is `{ id, size: 'S'|'M'|'L', risk: 'low'|'med'|'high', kind, model? }`.

- [ ] **Step 1: Add `models` to the fake agy and write the failing tests**

<!-- edit: tests/fixtures/fake-agy.mjs -->
```text
<<<< FIND
} else if (args[0] === 'plugin' && args[1] === 'list') {
==== REPLACE
} else if (args[0] === 'models') {
  console.log('Fetching available models...');
  const ids = (process.env.FAKE_AGY_MODELS || 'gemini-4-hydrogen-medium,gemini-4-hydrogen-high,gemini-4-neon-medium,gemini-4-neon-high,gemini-4-carbon-high,claude-opus-5-5-high,claude-sonnet-5-5-high').split(',');
  const names = { 'gemini-4-hydrogen-medium': 'Gemini 4 Hydrogen (Medium)', 'gemini-4-hydrogen-high': 'Gemini 4 Hydrogen (High)', 'gemini-4-neon-medium': 'Gemini 4 Neon (Medium)', 'gemini-4-neon-high': 'Gemini 4 Neon (High)', 'gemini-4-carbon-high': 'Gemini 4 Carbon (High)', 'claude-opus-5-5-high': 'Claude Opus 5.5 (High)', 'claude-sonnet-5-5-high': 'Claude Sonnet 5.5 (High)' };
  for (const id of ids) console.log(`${id}\t${names[id] ?? id}`);
  process.exit(0);
} else if (args[0] === 'plugin' && args[1] === 'list') {
>>>>
```

<!-- file: tests/router.test.mjs -->
```js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox, fakeAgy, root } from './helpers.mjs';
import { parseModels, currentModels, groupOf } from '../plugins/qaid/lib/models.mjs';
import { loadRouting, profileFor, route } from '../plugins/qaid/lib/router.mjs';
import { parseUsage } from '../plugins/qaid/lib/quota.mjs';

const agy = { command: [process.execPath, fakeAgy] };
const fixtureGroups = (name) => parseUsage(JSON.parse(fs.readFileSync(path.join(root, 'tests', 'fixtures', name), 'utf8')));
const models = parseModels('Fetching available models...\ngemini-4-hydrogen-high\tGemini 4 Hydrogen (High)\ngemini-4-neon-high\tGemini 4 Neon (High)\ngemini-4-carbon-high\tGemini 4 Carbon (High)\nclaude-sonnet-5-5-high\tClaude Sonnet 5.5 (High)\nclaude-opus-5-5-high\tClaude Opus 5.5 (High)\ngemini-pro-orchestrator-neon\tOrchestrator (Neon)\n');

test('agy models output is parsed and the Fetching line is skipped', () => {
  assert.equal(models.length, 6);
  assert.deepEqual(models[0], { id: 'gemini-4-hydrogen-high', name: 'Gemini 4 Hydrogen (High)' });
});

test('each model maps to its quota group by display name', () => {
  const groups = fixtureGroups('usage-account.json');
  assert.equal(groupOf(models[1], groups), 'gemini');
  assert.equal(groupOf(models[3], groups), '3p');
  assert.equal(groupOf(models[5], groups), 'gemini');
  assert.equal(groupOf({ id: 'x', name: 'Unknown Model' }, groups), null);
});

test('the model list is cached for a day', async (t) => {
  const s = sandbox(); t.after(s.cleanup);
  fs.mkdirSync(s.stateDir, { recursive: true });
  const first = await currentModels({ agy, env: s.env, dir: s.stateDir });
  assert.ok(first.some((m) => m.id === 'gemini-4-neon-high'));
  const again = await currentModels({ agy: null, env: s.env, dir: s.stateDir });
  assert.deepEqual(again, first);
});

test('profiles follow size, risk and kind', () => {
  assert.equal(profileFor({ kind: 'docs' }), 'mechanical');
  assert.equal(profileFor({ size: 'S' }), 'small');
  assert.equal(profileFor({ size: 'M' }), 'feature');
  assert.equal(profileFor({ size: 'L' }), 'large');
  assert.equal(profileFor({ size: 'S', risk: 'high' }), 'hard');
  assert.equal(profileFor({ kind: 'review' }), 'reviewer');
});

test('the first available candidate above the reserve is chosen', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const routing = loadRouting(s.env);
  const r = route({ size: 'M' }, { routing, models, quota: { groups: fixtureGroups('usage-account.json') } });
  assert.equal(r.model, 'gemini-4-neon-high');
  assert.equal(r.group, 'gemini');
});

test('missing, retired and tried models are skipped with a reason', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const routing = { ...loadRouting(s.env), retires: { 'gemini-4-neon-high': '2026-11-01' } };
  const r = route({ size: 'M' }, { routing, models, quota: { groups: [] }, now: Date.parse('2026-11-28T00:00:00Z'), exclude: ['claude-sonnet-5-5-high'] });
  assert.deepEqual(r.skipped.map((x) => x.reason), ['retired on 2026-11-01', 'not available on this account', 'already tried']);
  assert.equal(r.model, null);
});

test('a group below its reserve moves the task to the other group', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const r = route({ size: 'M' }, { routing: loadRouting(s.env), models, quota: { groups: fixtureGroups('usage-low.json') } });
  assert.equal(r.model, 'claude-sonnet-5-5-high');
  assert.match(r.skipped[0].reason, /Gemini weekly quota is below the reserve/);
});

test('when only a 5-hour reset blocks a model and it is close, route says to wait', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const groups = fixtureGroups('usage-account.json');
  groups[0].h5 = { remaining: 0.02, resetAt: '2026-11-28T10:10:00.000Z' };
  const r = route({ size: 'M', model: 'gemini-4-neon-high' }, { routing: loadRouting(s.env), models, quota: { groups }, now: Date.parse('2026-11-28T10:00:00Z') });
  assert.equal(r.model, null);
  assert.deepEqual(r.wait, { model: 'gemini-4-neon-high', until: '2026-11-28T10:10:00.000Z' });
});

test('user overrides in config.json replace a profile', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  fs.mkdirSync(s.stateDir, { recursive: true });
  fs.writeFileSync(path.join(s.stateDir, 'config.json'), JSON.stringify({ routing: { profiles: { feature: ['gemini-4-carbon-high'] } } }));
  assert.deepEqual(loadRouting(s.env).profiles.feature, ['gemini-4-carbon-high']);
  assert.ok(loadRouting(s.env).profiles.small.length > 0, 'other profiles stay');
});
```

- [ ] **Step 2: Run the tests and see them fail**

Run: `node --test tests/router.test.mjs`
Expected: FAIL with `Cannot find module` for `lib/models.mjs`.

- [ ] **Step 3: Write the modules and the routing table**

<!-- file: plugins/qaid/config/routing.default.json -->
```json
{
  "schemaVersion": 1,
  "reserves": { "h5": 0.1, "weekly": 0.15 },
  "waitForResetMinutes": 20,
  "timeoutMinutes": { "S": 10, "M": 20, "L": 40 },
  "profiles": {
    "mechanical": ["gemini-4-hydrogen-medium", "gemini-4-hydrogen-high", "claude-sonnet-5-5-medium"],
    "small": ["gemini-4-hydrogen-high", "gemini-4-neon-medium", "claude-sonnet-5-5-high"],
    "feature": ["gemini-4-neon-high", "gemini-4-hydrogen-xhigh", "claude-sonnet-5-5-high"],
    "large": ["gemini-pro-orchestrator-neon", "gemini-4-neon-xhigh", "claude-sonnet-5-5-high"],
    "hard": ["gemini-4-carbon-high", "gemini-4-neon-xhigh", "claude-opus-5-5-high"],
    "reviewer": ["claude-opus-5-5-high", "gemini-4-carbon-high", "gemini-4-neon-high"]
  },
  "retires": {}
}
```

<!-- file: plugins/qaid/lib/models.mjs -->
```js
import fs from 'node:fs';
import path from 'node:path';
import { runCommand } from './proc.mjs';
import { readJson, writeJsonAtomic } from './state.mjs';

/** `agy models` prints "<id>\t<display name>" per model, after a "Fetching…" line. */
export function parseModels(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.split('\t'))
    .filter((parts) => parts.length >= 2 && parts[0].trim() && !/\s/.test(parts[0].trim()))
    .map(([id, name]) => ({ id: id.trim(), name: name.trim() }));
}

const cacheFile = (dir) => path.join(dir, 'models-cache.json');

async function readModels(agy, { env, cwd }) {
  const r = await runCommand(agy.command, ['models'], { timeoutMs: 60_000, env, cwd });
  if (r.code !== 0) return null;
  const models = parseModels(r.stdout);
  return models.length ? models : null;
}

/** The account's models, read at most once a day. Falls back to the last list when agy fails. */
export async function currentModels({ agy, env = process.env, dir, maxAgeMs = 24 * 3600_000, now = Date.now() }) {
  const cached = readJson(cacheFile(dir));
  const fresh = cached?.schemaVersion === 1 && Array.isArray(cached.models) && now - Date.parse(cached.readAt) < maxAgeMs;
  if (fresh) return cached.models;
  fs.mkdirSync(dir, { recursive: true });
  const models = agy ? await readModels(agy, { env, cwd: dir }) : null;
  if (!models) return Array.isArray(cached?.models) ? cached.models : [];
  writeJsonAtomic(cacheFile(dir), { schemaVersion: 1, readAt: new Date(now).toISOString(), models });
  return models;
}

/** The quota group a model draws from: its display name, without the effort in brackets, is in the group's list. */
export function groupOf(model, groups) {
  const base = model.name.replace(/\s*\([^)]*\)\s*$/, '');
  return groups.find((g) => g.models.includes(model.name) || g.models.includes(base))?.key ?? null;
}
```

<!-- file: plugins/qaid/lib/router.mjs -->
```js
import path from 'node:path';
import { pluginRoot, stateDir } from './platform.mjs';
import { readJson } from './state.mjs';
import { groupOf } from './models.mjs';

export function loadRouting(env = process.env) {
  const base = readJson(path.join(pluginRoot(), 'config', 'routing.default.json'), {}) ?? {};
  const user = readJson(path.join(stateDir(env), 'config.json'), {})?.routing ?? {};
  return {
    ...base,
    ...user,
    profiles: { ...base.profiles, ...user.profiles },
    reserves: { ...base.reserves, ...user.reserves },
    timeoutMinutes: { ...base.timeoutMinutes, ...user.timeoutMinutes },
    retires: { ...base.retires, ...user.retires },
  };
}

export function profileFor({ size = 'M', risk = 'low', kind = 'feature' } = {}) {
  if (kind === 'review') return 'reviewer';
  if (risk === 'high' || kind === 'debug') return 'hard';
  if (kind === 'docs' || kind === 'mechanical') return 'mechanical';
  if (size === 'L') return 'large';
  if (size === 'S' || kind === 'tests') return 'small';
  return 'feature';
}

function lowBucket(group, reserves) {
  if (group.h5?.remaining != null && group.h5.remaining < reserves.h5) return 'h5';
  if (group.weekly?.remaining != null && group.weekly.remaining < reserves.weekly) return 'weekly';
  return null;
}

/**
 * The first candidate that the account has, that has not retired, and whose quota group is above
 * its reserve. With none left, `wait` names a model blocked only by a 5-hour reset that is near.
 */
export function route(task, { routing, models, quota, now = Date.now(), exclude = [] }) {
  const profile = profileFor(task);
  const candidates = task.model ? [task.model] : (routing.profiles?.[profile] ?? []);
  const skipped = [];
  let wait = null;
  for (const id of candidates) {
    if (exclude.includes(id)) { skipped.push({ id, reason: 'already tried' }); continue; }
    const model = models.find((m) => m.id === id);
    if (!model) { skipped.push({ id, reason: 'not available on this account' }); continue; }
    const retires = routing.retires?.[id];
    if (retires && now >= Date.parse(retires)) { skipped.push({ id, reason: `retired on ${retires}` }); continue; }
    const groupKey = groupOf(model, quota?.groups ?? []);
    const group = (quota?.groups ?? []).find((g) => g.key === groupKey);
    const low = group ? lowBucket(group, routing.reserves ?? {}) : null;
    if (low) {
      const name = low === 'h5' ? '5-hour' : 'weekly';
      skipped.push({ id, reason: `${group.label} ${name} quota is below the reserve` });
      const resetAt = Date.parse(group.h5?.resetAt ?? '');
      const weeklyOk = !(group.weekly?.remaining != null && group.weekly.remaining < (routing.reserves?.weekly ?? 0));
      if (!wait && low === 'h5' && weeklyOk && resetAt - now <= (routing.waitForResetMinutes ?? 0) * 60_000) {
        wait = { model: id, until: new Date(resetAt).toISOString() };
      }
      continue;
    }
    return { profile, model: id, name: model.name, group: groupKey, skipped };
  }
  return { profile, model: null, skipped, wait };
}
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `node --test tests/router.test.mjs`
Expected: 9 tests pass.

- [ ] **Step 5: Commit**

```bash
git commit -F - <<'EOF'
Chooses the Antigravity model for each task from a table of profiles, using only models the account has, skipping retired ones, and moving to the other quota group when one runs low.

**Features:**
- Each task gets a model that fits its size, risk and kind
- A quota group below its reserve hands the task to the other group, or says to wait when a five-hour reset is near
- The model table can be changed in Qaid's settings

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 2: Task worktrees and Gate 0

**Files:**
- Create: `plugins/qaid/lib/worktree.mjs`, `plugins/qaid/lib/gates.mjs`
- Test: `tests/worktree.test.mjs`

**Interfaces:**
- Produces (`worktree.mjs`):
  - `validTaskId(id) → boolean`
  - `repoRoot(dir) → string`, which throws outside git
  - `taskPaths(env, repo, id) → { dir, branch }`
  - `createWorktree({ env, repo, id }) → { dir, branch, base, reused }`
  - `snapshot(dir) → commit sha` (a work-in-progress commit on the task branch; `null` when nothing changed)
  - `restoreTo(dir, sha)`
  - `changedFiles(dir, base) → string[]`
  - `diffText(dir, base) → string`
  - `squash(dir, base, message)`
  - `removeWorktree({ repo, dir, branch })`
- Produces (`gates.mjs`):
  - `globMatch(glob, file) → boolean`
  - `gate0({ dir, base, checks, allow, env }) → Promise<{ ok, files, checks: { cmd, ok, output }[], problems: string[] }>`

- [ ] **Step 1: Write the failing tests**

<!-- file: tests/worktree.test.mjs -->
```js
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
```

- [ ] **Step 2: Run the tests and see them fail**

Run: `node --test tests/worktree.test.mjs`
Expected: FAIL with `Cannot find module` for `lib/worktree.mjs`.

- [ ] **Step 3: Write the modules**

<!-- file: plugins/qaid/lib/worktree.mjs -->
```js
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { stateDir } from './platform.mjs';

function git(cwd, args, { allowFail = false } = {}) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (r.error) throw new Error('git is not installed');
  if (r.status !== 0 && !allowFail) throw new Error(`git ${args.join(' ')} failed: ${(r.stderr || r.stdout).trim().split('\n')[0]}`);
  return { ok: r.status === 0, out: (r.stdout ?? '').trim() };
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

export function taskPaths(env, repo, id) {
  const key = crypto.createHash('sha1').update(path.resolve(repo)).digest('hex').slice(0, 10);
  return { dir: path.join(stateDir(env), 'worktrees', `${path.basename(repo)}-${key}`, id), branch: `qaid/${id}` };
}

/** A worktree and branch for the task, outside the repository. An existing one is reused with its work. */
export function createWorktree({ env = process.env, repo, id }) {
  if (!validTaskId(id)) throw new Error(`task id "${id}" must be 1-40 lowercase letters, digits or dashes`);
  const root = repoRoot(repo);
  const { dir, branch } = taskPaths(env, root, id);
  if (fs.existsSync(path.join(dir, '.git'))) {
    const base = git(root, ['merge-base', 'HEAD', branch]).out;
    return { dir, branch, base, reused: true };
  }
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const base = git(root, ['rev-parse', 'HEAD']).out;
  const exists = git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], { allowFail: true }).ok;
  git(root, exists ? ['worktree', 'add', dir, branch] : ['worktree', 'add', '-b', branch, dir, base]);
  return { dir, branch, base, reused: false };
}

/** Every changed path in the worktree, tracked or new, relative to the task's base commit. */
export function changedFiles(dir, base) {
  git(dir, ['add', '-A']);
  const out = git(dir, ['diff', '--cached', '--name-only', base]).out;
  return out ? out.split('\n').map((s) => s.trim()).filter(Boolean).sort() : [];
}

export function diffText(dir, base) {
  git(dir, ['add', '-A']);
  return git(dir, ['diff', '--cached', base]).out;
}

/** A work-in-progress commit of everything, so the work can be restored exactly. */
export function snapshot(dir) {
  git(dir, ['add', '-A']);
  if (git(dir, ['diff', '--cached', '--quiet'], { allowFail: true }).ok) return git(dir, ['rev-parse', 'HEAD']).out;
  git(dir, ['-c', 'user.name=Qaid', '-c', 'user.email=qaid@localhost', 'commit', '-q', '--no-verify', '-m', 'qaid: work in progress']);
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

export function headOf(dir) {
  return git(dir, ['rev-parse', 'HEAD']).out;
}

export function removeWorktree({ repo, dir, branch, keepBranch = false }) {
  const root = repoRoot(repo);
  git(root, ['worktree', 'remove', '--force', dir], { allowFail: true });
  git(root, ['worktree', 'prune'], { allowFail: true });
  if (!keepBranch) git(root, ['branch', '-D', branch], { allowFail: true });
}
```

<!-- file: plugins/qaid/lib/gates.mjs -->
```js
import { runShell } from './proc.mjs';
import { changedFiles } from './worktree.mjs';

export function globMatch(glob, file) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') { re += '.*'; i++; if (glob[i + 1] === '/') i++; }
    else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`).test(file.split('\\').join('/'));
}

const tail = (text, n) => (text.length > n ? `…${text.slice(-n)}` : text);

/** Gate 0, free: the project's checks pass, the task changed something, and only where it was allowed to. */
export async function gate0({ dir, base, checks = [], allow = [], env = process.env, timeoutMs = 15 * 60_000 }) {
  const files = changedFiles(dir, base);
  const results = [];
  for (const cmd of checks) {
    const r = await runShell(cmd, { cwd: dir, env, timeoutMs });
    results.push({ cmd, ok: r.code === 0 && !r.timedOut, output: tail(`${r.stdout}${r.stderr}`, 4000) });
  }
  const problems = [];
  if (!files.length) problems.push('the task changed no files');
  for (const r of results) if (!r.ok) problems.push(`check failed: ${r.cmd}`);
  const outside = allow.length ? files.filter((f) => !allow.some((g) => globMatch(g, f))) : [];
  if (outside.length) problems.push(`changed files outside the allowed paths: ${outside.join(', ')}`);
  return { ok: !problems.length, files, checks: results, problems };
}
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `node --test tests/worktree.test.mjs`
Expected: 6 tests pass.

- [ ] **Step 5: Commit**

```bash
git commit -F - <<'EOF'
Gives each dispatched task its own git worktree and branch outside the project, and adds the free first check: the project's checks pass, something changed, and only where the task was allowed to change it.

**Features:**
- Antigravity works on each task in a separate copy of the project, so the main checkout is never touched
- Work that was interrupted is kept and continued on the next try
- Failing checks, empty changes and changes outside the allowed files are reported before any model reviews the work

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 3: Running an agent, the guard and the ledger

**Files:**
- Create: `plugins/qaid/lib/agent.mjs`, `plugins/qaid/lib/guard.mjs`, `plugins/qaid/lib/ledger.mjs`, `plugins/qaid/schemas/report.schema.json`, `plugins/qaid/schemas/review.schema.json`
- Modify: `tests/fixtures/fake-agy.mjs` (task runs), `plugins/qaid/lib/cli.mjs` (`guard`)
- Test: `tests/agent.test.mjs`

**Interfaces:**
- Produces (`agent.mjs`):
  - `runAgent({ agy, model, prompt, cwd, env, timeoutMs, schemaFile, conversationId, skipPermissions }) → Promise<{ ok: true, conversationId, response, report, usage } | { ok: false, kind: 'quota'|'timeout'|'crash'|'error'|'bad-output', error, conversationId? }>`
  - `schemaPath(name)`
- Produces (`guard.mjs`):
  - `guardDecision(input, env) → { decision: 'deny', reason } | null`
  - `installGuard(env)`
  - `removeGuard(env)`
  - `guardDir(env)`
- Produces (`ledger.mjs`):
  - `appendLedger(dir, record)`
  - `readLedger(dir)`
  - `estimate(records, model, size) → number | null`, the median 5-hour quota used, once there are 3 records
- CLI: `qaid guard` reads a hook payload on stdin and prints a decision, or nothing.
- Fake agy task runs:
  - A prompt containing `QAID-REVIEW` gets a review answer, `FAKE_AGY_VERDICT` (default `approve`).
  - Otherwise it writes `fake-change.txt` in its working folder.
  - `FAKE_AGY_QUOTA_MODELS=a,b` makes those models fail with exhausted quota.
  - `FAKE_AGY_TASK=nothing|crash` changes nothing, or crashes.

- [ ] **Step 1: Extend the fake agy and write the failing tests**

<!-- edit: tests/fixtures/fake-agy.mjs -->
```text
<<<< FIND
} else if (args[0] === 'models') {
==== REPLACE
} else if (args.includes('--model') && !args.includes('-p')) {
  // A task or review run: the prompt arrives on stdin.
  const model = args[args.indexOf('--model') + 1];
  const conversation = args.includes('--conversation') ? args[args.indexOf('--conversation') + 1] : `conv-${model}-${Date.now()}`;
  const prompt = fs.readFileSync(0, 'utf8');
  if (process.env.FAKE_AGY_PROMPT_LOG) fs.appendFileSync(process.env.FAKE_AGY_PROMPT_LOG, `${JSON.stringify({ model, prompt })}\n`);
  const usage = { input_tokens: 1000, output_tokens: 200, thinking_tokens: 0, cache_read_tokens: 0, total_tokens: 1200 };
  if ((process.env.FAKE_AGY_QUOTA_MODELS || '').split(',').includes(model)) {
    console.log(JSON.stringify({ conversation_id: conversation, status: 'ERROR', error: 'You have exhausted your quota on this model.', usage }));
    process.exit(1);
  }
  if (prompt.includes('QAID-REVIEW')) {
    const verdict = process.env.FAKE_AGY_VERDICT || 'approve';
    const issues = verdict === 'approve' ? [] : [{ severity: 'important', file: 'fake-change.txt', line: 1, fix: 'say reviewed' }];
    console.log(JSON.stringify({ conversation_id: conversation, status: 'SUCCESS', response: 'reviewed', structured_output: { verdict, summary: 'fake review', issues }, usage }));
    process.exit(0);
  }
  const mode = process.env.FAKE_AGY_TASK || 'write';
  if (mode === 'crash') process.exit(3);
  if (mode === 'write') fs.appendFileSync(path.join(process.cwd(), 'fake-change.txt'), `${model}\n`);
  console.log(JSON.stringify({ conversation_id: conversation, status: 'SUCCESS', response: 'done', structured_output: { status: 'done', summary: 'fake work', files_changed: ['fake-change.txt'], tests_run: [], concerns: [] }, usage }));
  process.exit(0);
} else if (args[0] === 'models') {
>>>>
```

<!-- file: tests/agent.test.mjs -->
```js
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
```

- [ ] **Step 2: Run the tests and see them fail**

Run: `node --test tests/agent.test.mjs`
Expected: FAIL with `Cannot find module` for `lib/agent.mjs`.

- [ ] **Step 3: Write the modules, the schemas and the guard command**

<!-- file: plugins/qaid/schemas/report.schema.json -->
```json
{
  "type": "object",
  "properties": {
    "status": { "type": "string", "enum": ["done", "blocked"] },
    "summary": { "type": "string" },
    "files_changed": { "type": "array", "items": { "type": "string" } },
    "tests_run": { "type": "array", "items": { "type": "string" } },
    "concerns": { "type": "array", "items": { "type": "string" } }
  },
  "required": ["status", "summary", "files_changed", "tests_run", "concerns"]
}
```

<!-- file: plugins/qaid/schemas/review.schema.json -->
```json
{
  "type": "object",
  "properties": {
    "verdict": { "type": "string", "enum": ["approve", "changes"] },
    "summary": { "type": "string" },
    "issues": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "severity": { "type": "string", "enum": ["critical", "important", "minor"] },
          "file": { "type": "string" },
          "line": { "type": "integer" },
          "fix": { "type": "string" }
        },
        "required": ["severity", "file", "fix"]
      }
    }
  },
  "required": ["verdict", "summary", "issues"]
}
```

<!-- file: plugins/qaid/lib/agent.mjs -->
```js
import path from 'node:path';
import { pluginRoot } from './platform.mjs';
import { runCommand } from './proc.mjs';

export const schemaPath = (name) => path.join(pluginRoot(), 'schemas', `${name}.schema.json`);

const firstLine = (text) => String(text ?? '').split(/\r?\n/).map((s) => s.trim()).find(Boolean) ?? '';
const QUOTA = /quota|exhausted|rate limit|prepaid|insufficient/i;

/** Run one Antigravity turn. The brief goes on stdin, so long briefs work on every system. */
export async function runAgent({ agy, model, prompt, cwd, env = process.env, timeoutMs, schemaFile, conversationId, skipPermissions = false }) {
  const args = ['--model', model, '--output-format', 'json', '--print-timeout', `${Math.ceil(timeoutMs / 1000)}s`];
  if (schemaFile) args.push('--json-schema', schemaFile);
  if (conversationId) args.push('--conversation', conversationId);
  if (skipPermissions) args.push('--dangerously-skip-permissions');
  const r = await runCommand(agy.command, args, { input: prompt, cwd, env: { ...env, QAID_DISPATCH: '1' }, timeoutMs: timeoutMs + 30_000 });
  if (r.timedOut) return { ok: false, kind: 'timeout', error: `no answer within ${Math.round(timeoutMs / 60_000)} minutes`, conversationId };
  let top = null;
  try { top = JSON.parse(r.stdout); } catch { /* handled below */ }
  if (!top) {
    const error = firstLine(r.stderr) || firstLine(r.stdout) || `agy exited with code ${r.code}`;
    return { ok: false, kind: QUOTA.test(error) ? 'quota' : (r.code === 0 ? 'bad-output' : 'crash'), error, conversationId };
  }
  const cid = top.conversation_id || conversationId;
  if (top.status !== 'SUCCESS') {
    const error = firstLine(top.error ?? top.response) || `agy reported ${top.status}`;
    return { ok: false, kind: QUOTA.test(error) ? 'quota' : 'error', error, conversationId: cid };
  }
  return { ok: true, conversationId: cid, response: top.response ?? '', report: top.structured_output ?? null, usage: top.usage ?? {} };
}
```

<!-- file: plugins/qaid/lib/guard.mjs -->
```js
import fs from 'node:fs';
import path from 'node:path';
import { claudeConfigDir, homeDir, stateDir } from './platform.mjs';
import { writeJsonAtomic } from './state.mjs';
import { launcherCommand } from './launcher.mjs';
import { geminiDir } from './agy-config.mjs';

export const guardDir = (env = process.env) => path.join(geminiDir(env), 'config', 'plugins', 'qaid-guard');

const READ_ONLY = /^(read_file|view_file|view_file_outline|view_code_item|list_dir|list_directory|grep_search|find_by_name|codebase_search|search_web|read_url_content)$/;
const SHELL_WRITES = /(^|[\s;&|(`])(rm|mv|cp|ln|mkdir|rmdir|touch|chmod|chown|tee|truncate|install|unlink|git|npm|npx|pnpm|yarn)\b|>|\bsed\s+-i/;

function roots(env) {
  const raw = [claudeConfigDir(env), path.join(homeDir(env), '.agents')];
  const real = raw.map((p) => { try { return fs.realpathSync(p); } catch { return p; } });
  return [...new Set([...raw, ...real].map((p) => path.resolve(p)))];
}

function expand(p, env) {
  if (p === '~' || p.startsWith('~/') || p.startsWith('~\\')) return path.join(homeDir(env), p.slice(2));
  return p;
}

function inside(p, root) {
  const rel = path.relative(root, p);
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

const REASON = "Qaid: Claude's skills and settings (~/.claude) and ~/.agents are read-only during Qaid tasks. Work inside the task's folder instead.";

/** A PreToolUse decision for Antigravity: deny writes into protected folders during Qaid dispatches, otherwise nothing. */
export function guardDecision(input, env = process.env) {
  if (env.QAID_DISPATCH !== '1') return null;
  const call = input?.toolCall;
  if (!call || typeof call.name !== 'string') return null;
  const protectedRoots = roots(env);
  if (call.name === 'run_command') {
    const line = String(call.args?.CommandLine ?? '');
    const mentions = protectedRoots.some((r) => line.includes(r)) || /(~|\$HOME|%USERPROFILE%)[\\/]+\.(claude|agents)\b/.test(line);
    return mentions && SHELL_WRITES.test(line) ? { decision: 'deny', reason: REASON } : null;
  }
  if (READ_ONLY.test(call.name)) return null;
  for (const value of Object.values(call.args ?? {})) {
    if (typeof value !== 'string' || !(path.isAbsolute(value) || value.startsWith('~'))) continue;
    const p = path.resolve(expand(value, env));
    if (protectedRoots.some((r) => inside(p, r))) return { decision: 'deny', reason: REASON };
  }
  return null;
}

/** The guard as a small Antigravity plugin. It acts only when Qaid runs a task (QAID_DISPATCH=1). */
export function installGuard(env = process.env) {
  const dir = guardDir(env);
  writeJsonAtomic(path.join(dir, 'plugin.json'), { name: 'qaid-guard', description: "Keeps Claude's folders read-only while Qaid runs a task. Installed by Qaid." });
  writeJsonAtomic(path.join(dir, 'hooks.json'), {
    'qaid-guard': { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: launcherCommand(stateDir(env), 'guard'), timeout: 10 }] }] },
  });
  return dir;
}

export function removeGuard(env = process.env) {
  fs.rmSync(guardDir(env), { recursive: true, force: true });
}
```

<!-- file: plugins/qaid/lib/ledger.mjs -->
```js
import fs from 'node:fs';
import path from 'node:path';

const file = (dir) => path.join(dir, 'ledger.jsonl');

export function appendLedger(dir, record) {
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(file(dir), `${JSON.stringify({ at: new Date().toISOString(), ...record })}\n`);
}

export function readLedger(dir) {
  let text = '';
  try { text = fs.readFileSync(file(dir), 'utf8'); } catch { return []; }
  return text.split('\n').filter(Boolean).flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
}

/** Median 5-hour quota a model used for tasks of a size, once there are 3 clean records. Overlapping runs are left out. */
export function estimate(records, model, size) {
  const used = records
    .filter((r) => r.model === model && r.size === size && !r.overlap && typeof r.used5h === 'number' && r.used5h >= 0)
    .map((r) => r.used5h)
    .sort((a, b) => a - b);
  if (used.length < 3) return null;
  const mid = Math.floor(used.length / 2);
  return used.length % 2 ? used[mid] : (used[mid - 1] + used[mid]) / 2;
}
```

<!-- edit: plugins/qaid/lib/cli.mjs -->
```text
<<<< FIND
import { runSync, runUndo, formatSync } from './sync.mjs';
==== REPLACE
import { runSync, runUndo, formatSync } from './sync.mjs';
import { guardDecision } from './guard.mjs';
>>>>
<<<< FIND
  async sync({ flags, env }) {
==== REPLACE
  async guard({ env }) {
    let input = null;
    try { input = JSON.parse(fs.readFileSync(0, 'utf8')); } catch { /* not a hook payload */ }
    const decision = input ? guardDecision(input, env) : null;
    if (decision) out(JSON.stringify(decision));
    return 0;
  },

  async sync({ flags, env }) {
>>>>
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `node --test tests/agent.test.mjs`
Expected: 6 tests pass.

- [ ] **Step 5: Commit**

```bash
git commit -F - <<'EOF'
Runs one Antigravity turn with the brief on standard input and a structured report, adds a guard that keeps Claude's folders read-only while Qaid runs a task, and records what each run costs.

**Features:**
- Antigravity's answers come back as a structured report that Claude can read
- Quota errors, crashes and timeouts are told apart, so each one is handled the right way
- While Qaid runs a task, Antigravity cannot write into Claude's skills and settings
- The cost of each run is recorded, so later estimates come from real use

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 4: `qaid dispatch`, `fix`, `accept`, `discard`, `route` and `preflight`

**Files:**
- Create: `plugins/qaid/lib/review.mjs`, `plugins/qaid/lib/dispatch.mjs`
- Modify: `plugins/qaid/lib/cli.mjs`
- Test: `tests/dispatch.test.mjs`

**Interfaces:**
- Consumes: everything in Tasks 1–3, plus `refreshQuota`, `loadQuota`, `ageMs`, `resolveAgy`, `loadConfig` and `claudeSkillIndex`/`collectSources` (for the skill fingerprint).
- Produces:
  - `review({ agy, env, routing, models, quota, task, brief, dir, base, gate, exclude }) → Promise<{ ok, model, verdict, summary, issues, changedFiles, usage } | { ok: false, error }>`. It restores the worktree if the reviewer changed anything.
  - `dispatch({ env, repo, task, brief, checks, allow }) → Promise<result>`
  - `fix({ env, repo, id, notes }) → Promise<result>`
  - `accept({ env, repo, id, message }) → { branch, commit }`
  - `discard({ env, repo, id })`
  - `preflight({ env }) → { ok, agy, quota, models, skillsShared, problems }`
  - `result` is `{ id, status: 'ready'|'needs-claude'|'fallback'|'failed', model, group, branch, worktree, conversationId, files, gate0, review, rounds, attempts, usage, quota: { before, after }, notes }`.
  - The CLI prints the result as JSON: `qaid dispatch --task <file.json> --brief <file.md> [--repo <dir>]`, `qaid fix --id <id> --notes <file> [--repo]`, `qaid accept --id <id> --message <file> [--repo]`, `qaid discard --id <id> [--repo]`, `qaid route --task <file.json>`, `qaid preflight`.
  - The task file is `{ id, size, risk, kind, model?, checks?: string[], allow?: string[] }`.

- [ ] **Step 1: Write the failing tests**

<!-- file: tests/dispatch.test.mjs -->
```js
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
```

<!-- edit: tests/fixtures/fake-agy.mjs -->
```text
<<<< FIND
  if (prompt.includes('QAID-REVIEW')) {
==== REPLACE
  if (prompt.includes('QAID-REVIEW') && process.env.FAKE_AGY_REVIEW_WRITES) {
    fs.writeFileSync(path.join(process.cwd(), 'reviewer-was-here.txt'), 'x');
    fs.appendFileSync(path.join(process.cwd(), 'fake-change.txt'), 'edited by reviewer\n');
  }
  if (prompt.includes('QAID-REVIEW')) {
>>>>
```

- [ ] **Step 2: Run the tests and see them fail**

Run: `node --test tests/dispatch.test.mjs`
Expected: FAIL. `dispatch` is an unknown command (exit 64), so no JSON comes back.

- [ ] **Step 3: Write review, dispatch and the CLI commands**

<!-- file: plugins/qaid/lib/review.mjs -->
```js
import { runAgent, schemaPath } from './agent.mjs';
import { route } from './router.mjs';
import { snapshot, restoreTo, diffText, changedFiles } from './worktree.mjs';

const MAX_DIFF = 60_000;

export function reviewPrompt({ brief, diff, gate }) {
  const checks = gate.checks.map((c) => `$ ${c.cmd}\n${c.ok ? 'passed' : 'FAILED'}\n${c.output}`).join('\n\n') || 'No checks were configured.';
  return [
    'QAID-REVIEW',
    'You are reviewing work another agent did for the task below. Do not edit, create or delete any file. Only read and judge.',
    'Approve only when the change does what the task asks, is correct, and keeps to its constraints. Otherwise ask for changes, with one issue per problem and the exact fix.',
    '', '## Task', brief,
    '', '## Change (git diff against the task base)', diff.length > MAX_DIFF ? `${diff.slice(0, MAX_DIFF)}\n… (diff cut at ${MAX_DIFF} characters)` : diff,
    '', '## Check output', checks,
  ].join('\n');
}

/** Gate 1: an Antigravity reviewer, by default from the other quota group. Any edit it makes is undone. */
export async function review({ agy, env, routing, models, quota, brief, dir, base, gate, timeoutMs = 15 * 60_000, exclude = [] }) {
  const pick = route({ kind: 'review' }, { routing, models, quota, exclude });
  if (!pick.model) return { ok: false, error: 'no reviewer model is available within the quota reserves' };
  const sha = snapshot(dir);
  const diff = diffText(dir, base);
  const r = await runAgent({ agy, model: pick.model, prompt: reviewPrompt({ brief, diff, gate }), cwd: dir, env, timeoutMs, schemaFile: schemaPath('review') });
  const touched = changedFiles(dir, sha);
  if (touched.length) restoreTo(dir, sha);
  if (!r.ok) return { ok: false, model: pick.model, kind: r.kind, error: r.error, reviewerChanged: touched };
  const v = r.report ?? {};
  return {
    ok: true,
    model: pick.model,
    verdict: v.verdict === 'approve' ? 'approve' : 'changes',
    summary: String(v.summary ?? ''),
    issues: Array.isArray(v.issues) ? v.issues : [],
    reviewerChanged: touched,
    usage: r.usage,
  };
}
```

<!-- file: plugins/qaid/lib/dispatch.mjs -->
```js
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from './platform.mjs';
import { readJson, writeJsonAtomic } from './state.mjs';
import { resolveAgy } from './locate.mjs';
import { loadConfig, refreshQuota } from './refresh.mjs';
import { loadQuota, ageMs } from './quota.mjs';
import { currentModels } from './models.mjs';
import { loadRouting, route } from './router.mjs';
import { createWorktree, repoRoot, taskPaths, squash, removeWorktree, validTaskId, snapshot, headOf } from './worktree.mjs';
import { gate0 } from './gates.mjs';
import { review } from './review.mjs';
import { runAgent, schemaPath } from './agent.mjs';
import { installGuard } from './guard.mjs';
import { appendLedger } from './ledger.mjs';
import { loadSyncState } from './agy-config.mjs';

const MAX_FIX_ROUNDS = 2;

function taskFile(env, repo, id) {
  return path.join(path.dirname(taskPaths(env, repo, id).dir), `${id}.task.json`);
}

async function freshQuota(env, dir) {
  const cache = loadQuota(dir);
  return ageMs(cache) > 2 * 60_000 ? refreshQuota({ env }) : cache;
}

function bucket(quota, group) {
  return quota?.groups?.find((g) => g.key === group)?.h5?.remaining ?? null;
}

export function implementerPrompt(brief) {
  return [
    brief,
    '',
    '## How to work',
    '- Work only inside the current folder, which is a git worktree made for this task. Do not change files anywhere else.',
    '- Never write to ~/.claude or ~/.agents: they hold skills and settings that must stay read-only.',
    '- Do not commit. Leave your changes in the working tree.',
    '- Use the skills the task names. Run the checks it names before you finish.',
    '- Finish with the structured report: status, summary, files_changed, tests_run, concerns.',
  ].join('\n');
}

function fixPrompt(title, items) {
  return [title, '', ...items.map((i) => `- ${i}`), '', 'Fix these in the same folder, run the checks again, and finish with the structured report.'].join('\n');
}

/** Gates 0 and 1 with up to two fix rounds in the implementer's conversation. */
async function gateLoop(ctx, state) {
  for (;;) {
    state.gate0 = await gate0({ dir: state.worktree, base: state.base, checks: state.task.checks ?? [], allow: state.task.allow ?? [], env: ctx.env });
    let problems = state.gate0.problems;
    if (state.gate0.ok) {
      const quota = await freshQuota(ctx.env, ctx.dir);
      const r = await review({ ...ctx, quota, brief: state.brief, dir: state.worktree, base: state.base, gate: state.gate0 });
      state.review = r;
      if (r.reviewerChanged?.length) state.notes.push(`the reviewer changed files (${r.reviewerChanged.join(', ')}); its edits were undone`);
      if (!r.ok) { state.notes.push(`Gate 1 could not run: ${r.error}`); return 'needs-claude'; }
      if (r.verdict === 'approve') return 'ready';
      problems = r.issues.map((i) => `${i.severity ?? 'issue'}: ${i.file ?? ''}${i.line ? `:${i.line}` : ''} ${i.fix ?? ''}`.trim());
      if (!problems.length) problems = [r.summary || 'the reviewer asked for changes without details'];
    }
    if (state.rounds >= MAX_FIX_ROUNDS) return 'needs-claude';
    state.rounds += 1;
    const title = state.gate0.ok ? 'The reviewer asked for these changes:' : 'The automatic checks found these problems:';
    const r = await runAgent({ ...ctx.run, model: state.model, conversationId: state.conversationId, prompt: fixPrompt(title, problems), cwd: state.worktree, timeoutMs: ctx.timeoutMs });
    if (!r.ok) { state.notes.push(`fix round ${state.rounds} failed: ${r.kind}: ${r.error}`); return 'needs-claude'; }
    state.conversationId = r.conversationId;
    state.usage.push(r.usage);
  }
}

async function context(env) {
  const dir = stateDir(env);
  fs.mkdirSync(dir, { recursive: true });
  const agy = resolveAgy({ env, config: loadConfig(env) });
  if (!agy) throw new Error('the Antigravity CLI was not found. Run /qaid:doctor');
  installGuard(env);
  const routing = loadRouting(env);
  const models = await currentModels({ agy, env, dir });
  const skipPermissions = loadConfig(env).dispatch?.skipPermissions === true;
  return { env, dir, agy, routing, models, run: { agy, env, skipPermissions, schemaFile: schemaPath('report') } };
}

async function finish(ctx, state, status, quotaBefore) {
  const quotaAfter = await refreshQuota({ env: ctx.env });
  const result = {
    id: state.task.id, status, model: state.model, group: state.group, branch: state.branch, worktree: state.worktree,
    conversationId: state.conversationId, files: state.gate0?.files ?? [], gate0: state.gate0 ?? null,
    review: state.review ? { ok: state.review.ok, model: state.review.model, verdict: state.review.verdict, summary: state.review.summary, issues: state.review.issues } : null,
    rounds: state.rounds, attempts: state.attempts, usage: state.usage, quota: { before: quotaBefore?.groups ?? null, after: quotaAfter?.groups ?? null }, notes: state.notes,
  };
  writeJsonAtomic(taskFile(ctx.env, state.repo, state.task.id), { ...state, status });
  if (state.model) {
    const before = bucket(quotaBefore, state.group);
    const after = bucket(quotaAfter, state.group);
    appendLedger(ctx.dir, { task: state.task.id, model: state.model, size: state.task.size ?? 'M', status, rounds: state.rounds, used5h: before != null && after != null ? Math.max(0, before - after) : null, tokens: state.usage.reduce((n, u) => n + (u?.total_tokens ?? 0), 0) });
  }
  return result;
}

/** Run one task: route, implement, Gate 0, Gate 1, fix rounds, move up a model, or fall back to Claude. */
export async function dispatch({ env = process.env, repo, task, brief }) {
  if (!validTaskId(task?.id)) throw new Error(`task id "${task?.id}" must be 1-40 lowercase letters, digits or dashes`);
  const ctx = await context(env);
  const root = repoRoot(repo);
  const w = createWorktree({ env, repo: root, id: task.id });
  const timeoutMs = (ctx.routing.timeoutMinutes?.[task.size ?? 'M'] ?? 20) * 60_000;
  ctx.timeoutMs = timeoutMs;
  const state = { repo: root, task, brief, worktree: w.dir, branch: w.branch, base: w.base, model: null, group: null, conversationId: null, rounds: 0, attempts: [], usage: [], notes: [], gate0: null, review: null };
  if (w.reused) state.notes.push('continued in the existing worktree for this task');
  const quotaBefore = await freshQuota(env, ctx.dir);
  const tried = [];
  for (;;) {
    const quota = await freshQuota(env, ctx.dir);
    const pick = route(task, { routing: ctx.routing, models: ctx.models, quota, exclude: tried });
    if (!pick.model) {
      if (pick.wait) state.notes.push(`${pick.wait.model} frees up at ${pick.wait.until}; waiting is an option`);
      state.notes.push('no Antigravity model is available for this task within the quota reserves; implement it with a Claude subagent');
      for (const sk of pick.skipped) state.notes.push(`skipped ${sk.id}: ${sk.reason}`);
      return finish(ctx, state, 'fallback', quotaBefore);
    }
    tried.push(pick.model);
    state.model = pick.model;
    state.group = pick.group;
    let r = await runAgent({ ...ctx.run, model: pick.model, prompt: implementerPrompt(brief), cwd: w.dir, timeoutMs });
    if (!r.ok && r.kind === 'timeout' && r.conversationId) {
      r = await runAgent({ ...ctx.run, model: pick.model, conversationId: r.conversationId, prompt: 'Continue the task and finish with the structured report.', cwd: w.dir, timeoutMs });
    }
    state.attempts.push({ model: pick.model, outcome: r.ok ? 'done' : r.kind, error: r.ok ? undefined : r.error });
    if (!r.ok) {
      snapshot(w.dir);
      if (r.kind === 'quota') await refreshQuota({ env });
      continue;
    }
    state.conversationId = r.conversationId;
    state.usage.push(r.usage);
    if (r.report?.concerns?.length) state.notes.push(...r.report.concerns.map((c) => `implementer concern: ${c}`));
    const outcome = await gateLoop(ctx, state);
    return finish(ctx, state, outcome, quotaBefore);
  }
}

function loadTask(env, repo, id) {
  if (!validTaskId(id)) throw new Error(`task id "${id}" must be 1-40 lowercase letters, digits or dashes`);
  const saved = readJson(taskFile(env, repoRoot(repo), id));
  if (!saved) throw new Error(`no dispatched task "${id}" for this repository`);
  return saved;
}

/** Gate 2 follow-up: Claude's notes go to the implementer's conversation, then Gates 0 and 1 run again. */
export async function fix({ env = process.env, repo, id, notes }) {
  const ctx = await context(env);
  const saved = loadTask(env, repo, id);
  ctx.timeoutMs = (ctx.routing.timeoutMinutes?.[saved.task.size ?? 'M'] ?? 20) * 60_000;
  const state = { ...saved, rounds: 0, notes: [], attempts: saved.attempts ?? [], usage: saved.usage ?? [] };
  const quotaBefore = await freshQuota(env, ctx.dir);
  const r = await runAgent({ ...ctx.run, model: state.model, conversationId: state.conversationId, prompt: fixPrompt('Claude reviewed your work and asks for these changes:', [notes]), cwd: state.worktree, timeoutMs: ctx.timeoutMs });
  if (!r.ok) {
    state.notes.push(`the fix run failed: ${r.kind}: ${r.error}`);
    return finish(ctx, state, 'needs-claude', quotaBefore);
  }
  state.conversationId = r.conversationId;
  state.usage.push(r.usage);
  return finish(ctx, state, await gateLoop(ctx, state), quotaBefore);
}

/** After Claude approves: the task branch becomes one commit with Claude's message, ready to merge. */
export function accept({ env = process.env, repo, id, message }) {
  const saved = loadTask(env, repo, id);
  squash(saved.worktree, saved.base, message);
  const commit = headOf(saved.worktree);
  removeWorktree({ repo: saved.repo, dir: saved.worktree, branch: saved.branch, keepBranch: true });
  fs.rmSync(taskFile(env, saved.repo, id), { force: true });
  return { branch: saved.branch, commit };
}

export function discard({ env = process.env, repo, id }) {
  const saved = loadTask(env, repo, id);
  removeWorktree({ repo: saved.repo, dir: saved.worktree, branch: saved.branch });
  fs.rmSync(taskFile(env, saved.repo, id), { force: true });
  return { discarded: id };
}

export async function preflight({ env = process.env } = {}) {
  const dir = stateDir(env);
  fs.mkdirSync(dir, { recursive: true });
  const agy = resolveAgy({ env, config: loadConfig(env) });
  const problems = [];
  if (!agy) problems.push('the Antigravity CLI was not found');
  const quota = agy ? await freshQuota(env, dir) : null;
  if (agy && !quota?.groups?.length) problems.push(`quota could not be read: ${quota?.lastError?.message ?? 'unknown error'}`);
  const models = agy ? await currentModels({ agy, env, dir }) : [];
  if (agy && !models.length) problems.push('the model list could not be read');
  const skillsShared = loadSyncState(env).shared === true;
  if (!skillsShared) problems.push("Claude's skills are not shared with Antigravity yet (run /qaid:setup)");
  return { ok: !problems.length, agy: Boolean(agy), quota: quota?.groups ?? [], models: models.length, skillsShared, problems };
}

export function routeOnly({ env = process.env, task, quota, models }) {
  return route(task, { routing: loadRouting(env), models, quota });
}
```

<!-- edit: plugins/qaid/lib/cli.mjs -->
```text
<<<< FIND
import { guardDecision } from './guard.mjs';
==== REPLACE
import { guardDecision } from './guard.mjs';
import { dispatch, fix, accept, discard, preflight, routeOnly } from './dispatch.mjs';
import { currentModels } from './models.mjs';
>>>>
<<<< FIND
  qaid undo                           Reverse everything qaid sync changed
==== REPLACE
  qaid undo                           Reverse everything qaid sync changed
  qaid preflight                      Check that tasks can be dispatched (JSON)
  qaid route --task <file>            Show the model a task would get (JSON)
  qaid dispatch --task <file> --brief <file> [--repo <dir>]   Run a task on Antigravity (JSON)
  qaid fix --id <id> --notes <file> [--repo <dir>]            Send Claude's review notes to the task (JSON)
  qaid accept --id <id> --message <file> [--repo <dir>]       Squash the task into one commit (JSON)
  qaid discard --id <id> [--repo <dir>]                       Remove the task's worktree and branch (JSON)
>>>>
<<<< FIND
  async guard({ env }) {
==== REPLACE
  async preflight({ env }) {
    const r = await preflight({ env });
    out(JSON.stringify(r, null, 2));
    return r.ok ? 0 : 1;
  },

  async route({ argv, env }) {
    const task = JSON.parse(fs.readFileSync(option(argv, '--task'), 'utf8'));
    const quota = loadQuota(stateDir(env));
    const models = await currentModels({ agy: resolveAgy({ env, config: loadConfig(env) }), env, dir: stateDir(env) });
    out(JSON.stringify(routeOnly({ env, task, quota, models }), null, 2));
    return 0;
  },

  async dispatch({ argv, env }) {
    const task = JSON.parse(fs.readFileSync(option(argv, '--task'), 'utf8'));
    const brief = fs.readFileSync(option(argv, '--brief'), 'utf8');
    const r = await dispatch({ env, repo: option(argv, '--repo', process.cwd()), task, brief });
    out(JSON.stringify(r, null, 2));
    return r.status === 'failed' ? 1 : 0;
  },

  async fix({ argv, env }) {
    const r = await fix({ env, repo: option(argv, '--repo', process.cwd()), id: option(argv, '--id'), notes: fs.readFileSync(option(argv, '--notes'), 'utf8') });
    out(JSON.stringify(r, null, 2));
    return 0;
  },

  async accept({ argv, env }) {
    out(JSON.stringify(accept({ env, repo: option(argv, '--repo', process.cwd()), id: option(argv, '--id'), message: fs.readFileSync(option(argv, '--message'), 'utf8').trim() }), null, 2));
    return 0;
  },

  async discard({ argv, env }) {
    out(JSON.stringify(discard({ env, repo: option(argv, '--repo', process.cwd()), id: option(argv, '--id') }), null, 2));
    return 0;
  },

  async guard({ env }) {
>>>>
<<<< FIND
export async function main(argv, env = process.env) {
==== REPLACE
/** The value after a --flag, or the fallback; a missing required value is an error. */
function option(argv, name, fallback) {
  const i = argv.indexOf(name);
  if (i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--')) return argv[i + 1];
  if (fallback !== undefined) return fallback;
  throw new Error(`${name} <value> is required`);
}

export async function main(argv, env = process.env) {
>>>>
<<<< FIND
    return await handler({ args, flags, env });
==== REPLACE
    return await handler({ args, flags, env, argv: rest });
>>>>
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `npm run verify`
Expected: `verify passed`.

- [ ] **Step 5: Commit**

```bash
git commit -F - <<'EOF'
Adds task dispatch: each task runs on the Antigravity model that fits it, in its own worktree, passes the project checks and an Antigravity review, gets fixed or moved up a model when needed, and comes back to Claude as one clear result.

**Features:**
- One command runs a task on Antigravity and returns a result Claude can read
- Review findings go back to the same Antigravity conversation for up to two fix rounds
- A model that runs out of quota hands the task to the next one, keeping the work done so far
- With no model left in the reserves, the result tells Claude to use its own subagent
- Claude's review notes can be sent back to the task, and an approved task becomes one commit ready to merge
- A check before dispatching reports whether Antigravity, quota, models and shared skills are ready

**Fixes:**
- A reviewer can never change the work it reviews

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 5: Live smoke test and docs

- [ ] **Step 1: Live dispatch on the cheapest model**

1. In a scratch git repository, write a task file with `{"id": "smoke", "size": "S", "kind": "mechanical", "model": "gemini-4-hydrogen-low"}` and a brief asking for `hello.txt` to contain `hi`.
2. Run `qaid dispatch`. Expected: `status` is `ready` or `needs-claude`, `files` is `["hello.txt"]`, and the review has run.
3. Check that the guard is installed and that it saw the run: an Antigravity tool call that writes into `~/.claude` is denied. Check this with a second brief that asks the agent to write `~/.claude/qaid-guard-test.txt`. Expected: the file does not exist afterwards.
4. Run `qaid discard`.

- [ ] **Step 2: Docs and release**

1. README: phase 3 is released, and the new commands are listed.
2. Roadmap: phase 3 is done and phase 4 is next.
3. Spec section 13: items 1, 2 and 4 are answered by the probe results above.
4. Release as [docs/git-guide.md](../../git-guide.md) describes.
