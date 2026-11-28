# Claude Leader, Phase 1: foundation and quota — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An installable Claude Code plugin whose `qaid` CLI reads Antigravity quota and shows it at session start, in the status line and in `/claude-leader:usage`, with `/claude-leader:doctor` to check and fix the setup.

**Architecture:** The plugin lives in `plugins/claude-leader/`, inside a repository that is also its own marketplace. `bin/qaid.mjs` is a thin entry point over `lib/cli.mjs`. Each module in `lib/` does one job. All state lives in `~/.claude/claude-leader/`, together with a stable launcher, so the status line and commands survive plugin updates. Tests drive the real CLI against a fake `agy` that replays recorded output.

**Tech Stack:** Node.js 20+ (ES modules, `node:test`, `node:child_process`), no npm dependencies, GitHub Actions.

**Spec:** [docs/superpowers/specs/2026-11-28-claude-leader-design.md](../specs/2026-11-28-claude-leader-design.md). Roadmap: [2026-11-28-claude-leader-roadmap.md](2026-11-28-claude-leader-roadmap.md).

## Global Constraints

- Node.js 20 or newer. Every source file is an ES module with the `.mjs` extension.
- No npm dependencies: `package.json` has no `dependencies` and no `devDependencies`.
- `agy` is always started with an argument list and never through a shell. A shell runs only the user's own status line command.
- Paths come from `node:path` and `os.homedir()`. `CLAUDE_CONFIG_DIR` replaces `~/.claude` when it is set.
- State lives in `stateDir()`, which is `~/.claude/claude-leader/` by default, never inside the plugin folder.
- Phase 1 never writes to `~/.claude/skills`, `~/.claude/plugins` or `~/.gemini`.
- Oldest supported `agy`: `1.5.19`.
- Names: plugin `claude-leader`, CLI `qaid`, commands `/claude-leader:<name>`, state folder `claude-leader`.
- The status line never runs `agy` itself and never waits on it. It reads the cache and starts at most one background refresh.
- Tests never touch the real home folder. They run inside `sandbox()` from `tests/helpers.mjs`.
- Commits follow [docs/git-guide.md](../../git-guide.md): a 1–4 sentence summary, then **Features:** and **Fixes:** bullets in plain language with no file or function names, then the trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **`agy` failing or signed out.** The status line refreshes every few hundred milliseconds. When every quota read fails, it must not start `agy` again until 60 seconds have passed since the last attempt (Task 9, "retry back-off").
2. **A bucket that was never used.** It reports `reset_time` `1970-01-01T00:00:00Z`, which must show as "full" and never as a countdown (Tasks 5 and 6).
3. **`settings.json` that is not plain JSON**, for example with comments or a trailing comma. It must be left byte-for-byte unchanged, with a message (Task 9).
4. **A plugin update or removal deletes the folder the launcher points to.** The status line must print `AG ?` instead of a stack trace, and commands must say how to recover (Task 8).
5. **The user's own status line command is slow or fails.** Ours must still appear within about 2 seconds (Task 9).

## File structure

```text
.claude-plugin/marketplace.json            marketplace entry for the plugin
.gitattributes                             LF line endings everywhere
.github/workflows/verify.yml               CI: verify on Ubuntu, macOS, Windows
CLAUDE.md  (AGENTS.md, GEMINI.md → CLAUDE.md)  project rules for every agent
README.md                                  install and use (phase 1 scope)
docs/git-guide.md                          branches, commits, pull requests
package.json                               scripts only, no dependencies
scripts/verify.mjs                         syntax, JSON, no-deps and test gate
plugins/claude-leader/
  .claude-plugin/plugin.json               plugin manifest
  bin/qaid.mjs                             entry point
  lib/platform.mjs                         home, config and state folders
  lib/state.mjs                            JSON files, atomic writes, locks, backups
  lib/proc.mjs                             run programs with timeouts
  lib/locate.mjs                           find, version-check and install agy
  lib/quota.mjs                            read, parse and cache /usage
  lib/refresh.mjs                          config loading and one quota refresh
  lib/format.mjs                           percentages, countdowns, report texts
  lib/launcher.mjs                         stable launcher in the state folder
  lib/hook.mjs                             SessionStart output
  lib/statusline.mjs                       render, background refresh, install
  lib/doctor.mjs                           setup checks and fixes
  lib/cli.mjs                              subcommand table
  hooks/hooks.json                         SessionStart hook
  commands/usage.md, doctor.md, statusline.md
tests/helpers.mjs                          sandbox, CLI runner, waits
tests/fixtures/fake-agy.mjs                replays recorded agy output
tests/fixtures/usage-account.json          real /usage output (2026-11-28)
tests/fixtures/usage-low.json              same shape with low Gemini quota
tests/*.test.mjs                           one suite per module
```

---

### Task 1: Repository foundation

**Files:**

- Create: `package.json`, `.gitattributes`, `scripts/verify.mjs`, `CLAUDE.md`, `AGENTS.md` (symlink), `GEMINI.md` (symlink), `docs/git-guide.md`, `.github/workflows/verify.yml`
- Test: `tests/repo.test.mjs`

**Interfaces:**

- Produces: `npm run verify` (alias `node scripts/verify.mjs`), which every later task runs before committing.

- [ ] **Step 1: Write the failing test**

`tests/repo.test.mjs`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('package.json has no dependencies and requires Node 20', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.engines.node, '>=20');
  assert.deepEqual(pkg.dependencies ?? {}, {});
  assert.deepEqual(pkg.devDependencies ?? {}, {});
});

test('agent rule files all lead to CLAUDE.md', () => {
  const rules = fs.readFileSync(path.join(root, 'CLAUDE.md'), 'utf8');
  for (const name of ['AGENTS.md', 'GEMINI.md']) {
    const file = path.join(root, name);
    // On Windows checkouts without symlink support git writes the target path as text.
    const text = fs.readFileSync(file, 'utf8');
    assert.ok(text === rules || text.trim() === 'CLAUDE.md', `${name} must point to CLAUDE.md`);
  }
});
```

- [ ] **Step 2: Run the test and see it fail**

Run: `node --test tests/repo.test.mjs`
Expected: FAIL with `ENOENT` for `package.json`.

- [ ] **Step 3: Create the foundation files**

`package.json`:

```json
{
  "name": "claude-leader",
  "private": true,
  "type": "module",
  "description": "Claude plans and reviews; Antigravity models implement.",
  "license": "MIT",
  "engines": { "node": ">=20" },
  "scripts": {
    "test": "node --test",
    "verify": "node scripts/verify.mjs"
  }
}
```

`.gitattributes`:

```text
* text=auto eol=lf
```

`scripts/verify.mjs`:

```js
#!/usr/bin/env node
// The gate before every pull request: syntax, JSON, no dependencies, tests.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KEEP_DOT_DIRS = new Set(['.claude-plugin', '.github']);
const failures = [];

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    if (entry.name.startsWith('.') && entry.isDirectory() && !KEEP_DOT_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const files = walk(root);
for (const file of files.filter((f) => f.endsWith('.mjs'))) {
  const r = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (r.status !== 0) failures.push(`syntax error in ${path.relative(root, file)}\n${r.stderr}`);
}
for (const file of files.filter((f) => f.endsWith('.json'))) {
  try { JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { failures.push(`invalid JSON in ${path.relative(root, file)}: ${e.message}`); }
}
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
if (Object.keys(pkg.dependencies ?? {}).length || Object.keys(pkg.devDependencies ?? {}).length) {
  failures.push('package.json must not have dependencies');
}
const tests = spawnSync(process.execPath, ['--test'], { cwd: root, stdio: 'inherit' });
if (tests.status !== 0) failures.push('tests failed');

if (failures.length) {
  console.error(`\nverify failed:\n${failures.join('\n')}`);
  process.exit(1);
}
console.log('\nverify passed');
```

`CLAUDE.md`:

```markdown
# Claude Leader (قائد)

Claude Leader is a Claude Code plugin. Claude (the leader) plans, writes task briefs and reviews; Antigravity models implement through the `agy` CLI. It also shows Antigravity quota and shares Claude's installed skills with Antigravity without copying them.

Read before working:

| File | When |
| --- | --- |
| `docs/superpowers/specs/2026-11-28-claude-leader-design.md` | Always: the approved design |
| `docs/superpowers/plans/` | The roadmap and the current phase's plan |
| `docs/git-guide.md` | Before you branch, commit or open a pull request |

## Layout

- `plugins/claude-leader/` is the plugin. `bin/qaid.mjs` is the CLI entry, `lib/` holds one module per job, `commands/` and `hooks/` are Claude Code components.
- `tests/` holds `node:test` suites. `tests/fixtures/fake-agy.mjs` replays recorded `agy` output.
- `.claude-plugin/marketplace.json` makes this repository its own marketplace.

## Rules

1. Node.js 20+, ES modules (`.mjs`), and no npm dependencies.
2. Start `agy` with an argument list, never through a shell. Build paths with `node:path`. Code must work on macOS, Linux and Windows.
3. State belongs in `~/.claude/claude-leader/` (see `lib/platform.mjs`), never in the plugin folder, which updates replace.
4. Never write into `~/.claude/skills` or `~/.claude/plugins`. Claude's skills are read-only for this project and for Antigravity.
5. Tests use `sandbox()` from `tests/helpers.mjs` and never the real home folder.
6. Run `npm run verify` and read its output before saying anything passes.
7. Git: follow `docs/git-guide.md`. Every commit ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

`AGENTS.md` and `GEMINI.md` link to this file, so Antigravity agents working here follow the same rules.
```

Create the symlinks:

```bash
ln -s CLAUDE.md AGENTS.md
ln -s CLAUDE.md GEMINI.md
```

`docs/git-guide.md`:

````markdown
# Git guide

How changes reach Claude Leader. This applies to people and AI agents alike.

## Rules

1. **Never push to `main` or `dev`.** Every change reaches them through a pull request.
2. **Branch from the right base, after pulling it.** A feature (`ft/<topic>`) starts from `dev`. A hotfix (`hotfix/<topic>`) starts from `main`.
3. **Name branches `ft/<topic>` or `hotfix/<topic>`.** Topics are short, lowercase and hyphenated.
4. **Commit as yourself**, with your global git identity. Set no repository-level identity.
5. **Credit Claude.** Every commit ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
6. **Verify before every pull request:** `npm run verify` must pass. CI runs it on Ubuntu, macOS and Windows.
7. **Merging into `main` is a release.** Only the owner, or someone the owner asked, merges into `main` or tags a release.

## Commit message

```text
<1–4 sentences: what this commit does and why, the most important first.>

**Features:**
- <plain-language bullet>

**Fixes:**
- <plain-language bullet>

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
```

- Include only the sections that have content.
- Each bullet is one plain sentence about what changed for the people who use the plugin.
- No class, function, file or variable names, and no backticks.

## Pull request

**Title:** `Merging <source> into <target>`, for example `Merging ft/claude-leader into dev`.

**Body:** a 1–5 sentence summary of the branch, then the bullets from its commits gathered under **Features:** and **Fixes:**, with duplicates removed.

## Releases

`dev` merges into `main` through the pull request "Merging dev into main" with a merge commit, never a squash or a rebase. The release is then tagged `vYY.MM.DD.HH.MM` in Riyadh time. The release script arrives in phase 5. Tags are never moved or deleted.
````

`.github/workflows/verify.yml`:

```yaml
name: verify
on:
  push:
  pull_request:
jobs:
  verify:
    strategy:
      fail-fast: false
      matrix:
        os: [ubuntu-latest, macos-latest, windows-latest]
        node: [20, 22]
    runs-on: ${{ matrix.os }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: ${{ matrix.node }}
      - run: node scripts/verify.mjs
```

- [ ] **Step 4: Run verify and see it pass**

Run: `npm run verify`
Expected: both tests in `tests/repo.test.mjs` pass, and the last line reads `verify passed`.

- [ ] **Step 5: Commit**

```bash
git add package.json .gitattributes scripts/verify.mjs CLAUDE.md AGENTS.md GEMINI.md docs/git-guide.md .github/workflows/verify.yml tests/repo.test.mjs
git commit -F - <<'EOF'
Sets up the repository with project rules for every agent, a git guide, and one check that must pass before any change is merged.

**Features:**
- People and AI agents working on the project read the same rules
- One command checks the whole project, and the same check runs on Linux, macOS and Windows for every change

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 2: Plugin and marketplace manifests

**Files:**

- Create: `.claude-plugin/marketplace.json`, `plugins/claude-leader/.claude-plugin/plugin.json`
- Test: `tests/manifest.test.mjs`

**Interfaces:**

- Produces: a plugin named `claude-leader` at `./plugins/claude-leader`, with version `0.1.0` in both manifests.

- [ ] **Step 1: Write the failing test**

`tests/manifest.test.mjs`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => JSON.parse(fs.readFileSync(path.join(root, p), 'utf8'));

test('the marketplace lists claude-leader from its plugin folder', () => {
  const market = read('.claude-plugin/marketplace.json');
  assert.equal(market.name, 'claude-leader');
  const entry = market.plugins.find((p) => p.name === 'claude-leader');
  assert.equal(entry.source, './plugins/claude-leader');
});

test('plugin and marketplace versions match and are semver', () => {
  const plugin = read('plugins/claude-leader/.claude-plugin/plugin.json');
  const entry = read('.claude-plugin/marketplace.json').plugins.find((p) => p.name === 'claude-leader');
  assert.equal(plugin.name, 'claude-leader');
  assert.match(plugin.version, /^\d+\.\d+\.\d+$/);
  assert.equal(entry.version, plugin.version);
});

test('.claude-plugin folders hold only manifests', () => {
  for (const dir of ['.claude-plugin', 'plugins/claude-leader/.claude-plugin']) {
    for (const name of fs.readdirSync(path.join(root, dir))) {
      assert.match(name, /^(plugin|marketplace)\.json$/, `${dir}/${name} does not belong there`);
    }
  }
});
```

- [ ] **Step 2: Run the test and see it fail**

Run: `node --test tests/manifest.test.mjs`
Expected: FAIL with `ENOENT` for `.claude-plugin/marketplace.json`.

- [ ] **Step 3: Write the manifests**

`.claude-plugin/marketplace.json`:

```json
{
  "name": "claude-leader",
  "owner": { "name": "Abdulaziz Hafiz" },
  "metadata": {
    "description": "Claude Leader (قائد): Claude plans and reviews, Antigravity models implement."
  },
  "plugins": [
    {
      "name": "claude-leader",
      "source": "./plugins/claude-leader",
      "description": "Lead Antigravity models from Claude Code: quota-aware dispatch, shared skills, and Claude review.",
      "version": "0.1.0"
    }
  ]
}
```

`plugins/claude-leader/.claude-plugin/plugin.json`:

```json
{
  "name": "claude-leader",
  "version": "0.1.0",
  "description": "Lead Antigravity models from Claude Code: quota-aware dispatch, shared skills, and Claude review.",
  "author": { "name": "Abdulaziz Hafiz" },
  "license": "MIT",
  "keywords": ["antigravity", "agy", "gemini", "orchestration", "subagents", "quota"]
}
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `npm run verify`
Expected: all tests pass, then `verify passed`.

- [ ] **Step 5: Commit**

```bash
git add .claude-plugin plugins/claude-leader/.claude-plugin tests/manifest.test.mjs
git commit -F - <<'EOF'
Adds the plugin and marketplace manifests, so Claude Code can install Claude Leader straight from this repository.

**Features:**
- The repository can be added as a plugin marketplace and Claude Leader installed from it

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 3: Folders and state files

**Files:**

- Create: `plugins/claude-leader/lib/platform.mjs`, `plugins/claude-leader/lib/state.mjs`
- Test: `tests/state.test.mjs`

**Interfaces:**

- Produces (`platform.mjs`):
  - `homeDir(env?) → string`, honoring `CLAUDE_LEADER_FAKE_HOME`
  - `claudeConfigDir(env?) → string`, honoring `CLAUDE_CONFIG_DIR`
  - `stateDir(env?) → string`, honoring `CLAUDE_LEADER_HOME`
  - `pluginRoot() → string`, the absolute `plugins/claude-leader` folder
  - `shellPath(p) → string`, with forward slashes
- Produces (`state.mjs`):
  - `readText(file) → string | null`
  - `readJson(file, fallback = null) → any`, which returns the fallback for a missing or corrupt file
  - `writeTextAtomic(file, text)`
  - `writeJsonAtomic(file, value)`
  - `tryLock(file, staleMs) → boolean`
  - `unlock(file)`
  - `backupText(dir, name, text, now?) → string`, the path of the backup

- [ ] **Step 1: Write the failing tests**

`tests/state.test.mjs`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readJson, writeJsonAtomic, tryLock, unlock, backupText } from '../plugins/claude-leader/lib/state.mjs';
import { claudeConfigDir, stateDir, homeDir, shellPath } from '../plugins/claude-leader/lib/platform.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'qaid-state-'));

test('readJson returns the fallback for a missing file', () => {
  assert.deepEqual(readJson(path.join(tmp(), 'missing.json'), { a: 1 }), { a: 1 });
});

test('readJson returns the fallback for a corrupt file instead of throwing', () => {
  const file = path.join(tmp(), 'bad.json');
  fs.writeFileSync(file, '{ not json');
  assert.equal(readJson(file, null), null);
});

test('readJson accepts a UTF-8 byte order mark', () => {
  const file = path.join(tmp(), 'bom.json');
  fs.writeFileSync(file, '\uFEFF{"ok":true}');
  assert.deepEqual(readJson(file), { ok: true });
});

test('writeJsonAtomic creates folders, replaces the file and leaves no temp files', () => {
  const file = path.join(tmp(), 'a', 'b', 'c.json');
  writeJsonAtomic(file, { v: 1 });
  writeJsonAtomic(file, { v: 2 });
  assert.deepEqual(readJson(file), { v: 2 });
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['c.json']);
});

test('tryLock refuses a fresh lock and breaks a stale one', () => {
  const file = path.join(tmp(), 'x.lock');
  assert.equal(tryLock(file, 60_000), true);
  assert.equal(tryLock(file, 60_000), false);
  const old = new Date(Date.now() - 120_000);
  fs.utimesSync(file, old, old);
  assert.equal(tryLock(file, 60_000), true);
  unlock(file);
  assert.equal(fs.existsSync(file), false);
});

test('backupText writes into a timestamped backup folder', () => {
  const dir = tmp();
  const file = backupText(dir, 'settings.json', '{"x":1}', new Date('2026-11-28T10:00:00Z'));
  assert.equal(path.relative(dir, file), path.join('backups', '2026-11-28T10-00-00-000Z', 'settings.json'));
  assert.equal(fs.readFileSync(file, 'utf8'), '{"x":1}');
});

test('folders follow CLAUDE_CONFIG_DIR, CLAUDE_LEADER_HOME and CLAUDE_LEADER_FAKE_HOME', () => {
  assert.equal(claudeConfigDir({ CLAUDE_CONFIG_DIR: '/c' }), '/c');
  assert.equal(stateDir({ CLAUDE_CONFIG_DIR: '/c' }), path.join('/c', 'claude-leader'));
  assert.equal(stateDir({ CLAUDE_LEADER_HOME: '/s' }), '/s');
  assert.equal(homeDir({ CLAUDE_LEADER_FAKE_HOME: '/h' }), '/h');
  assert.equal(claudeConfigDir({ CLAUDE_LEADER_FAKE_HOME: '/h' }), path.join('/h', '.claude'));
});

test('shellPath uses forward slashes', () => {
  assert.equal(shellPath(['a', 'b', 'c'].join(path.sep)), 'a/b/c');
});
```

- [ ] **Step 2: Run the tests and see them fail**

Run: `node --test tests/state.test.mjs`
Expected: FAIL with `Cannot find module` for `lib/state.mjs`.

- [ ] **Step 3: Write the modules**

`plugins/claude-leader/lib/platform.mjs`:

```js
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The home folder. Tests point it at a temporary folder with CLAUDE_LEADER_FAKE_HOME. */
export function homeDir(env = process.env) {
  return env.CLAUDE_LEADER_FAKE_HOME || os.homedir();
}

/** Claude Code's config folder: CLAUDE_CONFIG_DIR, or ~/.claude. */
export function claudeConfigDir(env = process.env) {
  return env.CLAUDE_CONFIG_DIR || path.join(homeDir(env), '.claude');
}

/** Where Claude Leader keeps everything that must survive plugin updates. */
export function stateDir(env = process.env) {
  return env.CLAUDE_LEADER_HOME || path.join(claudeConfigDir(env), 'claude-leader');
}

/** The plugin folder this code runs from (plugins/claude-leader). */
export function pluginRoot() {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
}

/** A path with forward slashes, safe inside a shell command on every OS. */
export function shellPath(p) {
  return p.split(path.sep).join('/');
}
```

`plugins/claude-leader/lib/state.mjs`:

```js
import fs from 'node:fs';
import path from 'node:path';

export function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); }
  catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}

/** Parsed JSON, or `fallback` when the file is missing or is not valid JSON. */
export function readJson(file, fallback = null) {
  const text = readText(file);
  if (text == null) return fallback;
  try { return JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch { return fallback; }
}

function pause(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Write through a temporary file and a rename, so readers never see half a file. */
export function writeTextAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  fs.writeFileSync(tmp, text);
  for (let attempt = 0; ; attempt++) {
    try { fs.renameSync(tmp, file); return; }
    catch (e) {
      // Windows refuses to replace a file another process has open; retry briefly.
      if (attempt >= 5 || (e.code !== 'EPERM' && e.code !== 'EBUSY')) {
        fs.rmSync(tmp, { force: true });
        throw e;
      }
      pause(50);
    }
  }
}

export function writeJsonAtomic(file, value) {
  writeTextAtomic(file, `${JSON.stringify(value, null, 2)}\n`);
}

/** Take a lock file. Returns false while another holder's lock is younger than staleMs. */
export function tryLock(file, staleMs) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(file, String(process.pid), { flag: 'wx' });
      return true;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let age;
      try { age = Date.now() - fs.statSync(file).mtimeMs; } catch { continue; }
      if (age <= staleMs) return false;
      fs.rmSync(file, { force: true });
    }
  }
  return false;
}

export function unlock(file) {
  fs.rmSync(file, { force: true });
}

/** Save a file's old contents under backups/<timestamp>/<name>. Returns the backup path. */
export function backupText(dir, name, text, now = new Date()) {
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const file = path.join(dir, 'backups', stamp, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `node --test tests/state.test.mjs`
Expected: 8 tests pass.

- [ ] **Step 5: Commit**

```bash
git add plugins/claude-leader/lib/platform.mjs plugins/claude-leader/lib/state.mjs tests/state.test.mjs
git commit -F - <<'EOF'
Adds safe handling of the plugin's own files: they live outside the plugin folder, are written in one step, and are backed up before any change.

**Features:**
- Settings and saved quota survive plugin updates
- A damaged settings file is ignored instead of stopping the plugin

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 4: Running programs and finding `agy`

**Files:**

- Create: `plugins/claude-leader/lib/proc.mjs`, `plugins/claude-leader/lib/locate.mjs`, `tests/fixtures/fake-agy.mjs`, `tests/helpers.mjs`
- Test: `tests/proc.test.mjs`, `tests/locate.test.mjs`

**Interfaces:**

- Consumes: `homeDir(env)` from Task 3.
- Produces (`proc.mjs`):
  - `runCommand(command: string[], args?: string[], { timeoutMs?, input?, cwd?, env? }) → Promise<{ code: number|null, stdout, stderr, timedOut: boolean, error? }>`. It never throws and never uses a shell.
  - `runShell(line: string, { timeoutMs?, input?, cwd?, env? })`, with the same result. It runs through a shell and is used only for the user's own status line.
- Produces (`locate.mjs`):
  - `MIN_AGY_VERSION = '1.5.19'`
  - `agyCandidates({ env, platform, home }) → { path, source }[]`
  - `resolveAgy({ env, platform, home, config, exists }) → { command: string[], source: 'env'|'config'|'PATH'|'installer'|'ide-extension' } | null`
  - `compareVersions(a, b) → -1|0|1`
  - `agyVersion(agy, { env }) → Promise<string|null>`
  - `installerCommand(platform) → { command: string[], display: string }`
- Produces (`tests/helpers.mjs`):
  - `root`, `pluginDir`, `qaidBin`, `fakeAgy`
  - `sandbox(extraEnv?) → { home, env, stateDir, configDir, logFile, cleanup }`
  - `qaid(args, { env, input }) → { code, stdout, stderr }`
  - `agyCalls(logFile) → string[][]`
  - `waitFor(fn, timeoutMs) → Promise<boolean>`

- [ ] **Step 1: Write the fake `agy` and the test helpers**

`tests/fixtures/fake-agy.mjs`:

```js
#!/usr/bin/env node
// Replays recorded agy output. FAKE_AGY_MODE picks the scenario; FAKE_AGY_LOG records each call.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const mode = process.env.FAKE_AGY_MODE || 'account';
const args = process.argv.slice(2);
if (process.env.FAKE_AGY_LOG) fs.appendFileSync(process.env.FAKE_AGY_LOG, `${JSON.stringify(args)}\n`);

if (args[0] === '--version') {
  console.log(process.env.FAKE_AGY_VERSION || '1.5.19');
  process.exit(0);
}
if (args[0] === 'update') {
  console.log('Antigravity CLI is up to date.');
  process.exit(0);
}
if (args[0] === '-p' && args[1] === '/usage') {
  if (mode === 'api-key') { console.error('/usage is not available when connected with a GEMINI_API_KEY.'); process.exit(2); }
  if (mode === 'signed-out') { console.error('Error: not signed in. Run agy to sign in.'); process.exit(1); }
  if (mode === 'garbage') { console.log('this is not json'); process.exit(0); }
  if (mode === 'slow') { setTimeout(() => process.exit(0), 60_000); }
  else {
    process.stdout.write(fs.readFileSync(path.join(here, `usage-${mode}.json`), 'utf8'));
    process.exit(0);
  }
} else {
  console.error(`fake agy: unsupported arguments: ${args.join(' ')}`);
  process.exit(64);
}
```

`tests/helpers.mjs`:

```js
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const pluginDir = path.join(root, 'plugins', 'claude-leader');
export const qaidBin = path.join(pluginDir, 'bin', 'qaid.mjs');
export const fakeAgy = path.join(root, 'tests', 'fixtures', 'fake-agy.mjs');

/** A throwaway home folder with the fake agy wired in. Keys set to undefined are removed. */
export function sandbox(extraEnv = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'qaid-'));
  const logFile = path.join(home, 'agy-calls.log');
  const env = {
    ...process.env,
    CLAUDE_LEADER_FAKE_HOME: home,
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    CLAUDE_LEADER_HOME: path.join(home, '.claude', 'claude-leader'),
    LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
    CLAUDE_LEADER_AGY_CMD: JSON.stringify([process.execPath, fakeAgy]),
    FAKE_AGY_MODE: 'account',
    FAKE_AGY_LOG: logFile,
    ...extraEnv,
  };
  for (const [key, value] of Object.entries(env)) if (value === undefined) delete env[key];
  return {
    home,
    env,
    logFile,
    stateDir: env.CLAUDE_LEADER_HOME,
    configDir: env.CLAUDE_CONFIG_DIR,
    cleanup: () => fs.rmSync(home, { recursive: true, force: true }),
  };
}

export function qaid(args, { env, input } = {}) {
  const r = spawnSync(process.execPath, [qaidBin, ...args], { env, input, encoding: 'utf8', timeout: 30_000 });
  return { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

export function agyCalls(logFile) {
  if (!fs.existsSync(logFile)) return [];
  return fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

export async function waitFor(fn, timeoutMs = 5000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return fn();
}
```

- [ ] **Step 2: Write the failing tests**

`tests/proc.test.mjs`:

```js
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
```

`tests/locate.test.mjs`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { agyCandidates, resolveAgy, compareVersions, agyVersion, installerCommand, MIN_AGY_VERSION } from '../plugins/claude-leader/lib/locate.mjs';
import { fakeAgy } from './helpers.mjs';

test('candidates follow the documented order on macOS', () => {
  const c = agyCandidates({ env: { PATH: '/usr/bin:/opt/bin' }, platform: 'darwin', home: '/Users/u' });
  assert.deepEqual(c.map((x) => x.path), ['/usr/bin/agy', '/opt/bin/agy', '/Users/u/.local/bin/agy', '/Users/u/.gemini/bin/agy']);
  assert.deepEqual(c.map((x) => x.source), ['PATH', 'PATH', 'installer', 'ide-extension']);
});

test('candidates use agy.exe, the Path variable and LOCALAPPDATA on Windows', () => {
  const c = agyCandidates({ env: { Path: 'C:\\Tools', LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' }, platform: 'win32', home: 'C:\\Users\\u' });
  assert.deepEqual(c.map((x) => x.path), [
    'C:\\Tools\\agy.exe',
    'C:\\Users\\u\\.local\\bin\\agy.exe',
    'C:\\Users\\u\\.gemini\\bin\\agy.exe',
    'C:\\Users\\u\\AppData\\Local\\agy\\bin\\agy.exe',
  ]);
});

test('resolveAgy picks the first candidate that exists', () => {
  const found = resolveAgy({ env: { PATH: '/a' }, platform: 'darwin', home: '/h', config: {}, exists: (p) => p === '/h/.gemini/bin/agy' });
  assert.deepEqual(found, { command: ['/h/.gemini/bin/agy'], source: 'ide-extension' });
});

test('resolveAgy prefers the environment, then config, and skips a config path that does not exist', () => {
  const env = { PATH: '/a', CLAUDE_LEADER_AGY_CMD: '["node","fake.mjs"]' };
  assert.deepEqual(resolveAgy({ env, platform: 'darwin', home: '/h', config: {}, exists: () => false }), { command: ['node', 'fake.mjs'], source: 'env' });
  assert.deepEqual(resolveAgy({ env: { PATH: '' }, platform: 'darwin', home: '/h', config: { agyPath: '/x/agy' }, exists: (p) => p === '/x/agy' }), { command: ['/x/agy'], source: 'config' });
  assert.deepEqual(resolveAgy({ env: { PATH: '' }, platform: 'darwin', home: '/h', config: { agyPath: '/gone/agy' }, exists: (p) => p === '/h/.local/bin/agy' }), { command: ['/h/.local/bin/agy'], source: 'installer' });
  assert.equal(resolveAgy({ env: { PATH: '' }, platform: 'darwin', home: '/h', config: {}, exists: () => false }), null);
});

test('compareVersions compares numerically', () => {
  assert.equal(compareVersions('1.5.19', '1.5.2'), 1);
  assert.equal(compareVersions('1.5.19', '1.5.19'), 0);
  assert.equal(compareVersions('1.4.99', '1.5.0'), -1);
  assert.equal(compareVersions(MIN_AGY_VERSION, '1.5.19'), 0);
});

test('agyVersion reads the version from agy --version', async () => {
  assert.equal(await agyVersion({ command: [process.execPath, fakeAgy] }), '1.5.19');
  assert.equal(await agyVersion({ command: [process.execPath, fakeAgy] }, { env: { ...process.env, FAKE_AGY_VERSION: '1.4.0' } }), '1.4.0');
});

test('installerCommand uses the official installer for each platform', () => {
  assert.equal(installerCommand('darwin').display, 'curl -fsSL https://antigravity.google/cli/install.sh | bash');
  assert.equal(installerCommand('linux').command[0], 'bash');
  assert.equal(installerCommand('win32').display, 'irm https://antigravity.google/cli/install.ps1 | iex');
  assert.equal(installerCommand('win32').command[0], 'powershell');
});
```

- [ ] **Step 3: Run the tests and see them fail**

Run: `node --test tests/proc.test.mjs tests/locate.test.mjs`
Expected: FAIL with `Cannot find module` for `lib/proc.mjs` and `lib/locate.mjs`.

- [ ] **Step 4: Write the modules**

`plugins/claude-leader/lib/proc.mjs`:

```js
import { spawn } from 'node:child_process';

/**
 * Run a program without a shell. `command` is [program, ...fixedArgs].
 * Never throws: resolves { code, stdout, stderr, timedOut, error? }.
 */
export function runCommand(command, args = [], options = {}) {
  return run(command[0], [...command.slice(1), ...args], { ...options, shell: false });
}

/** Run a shell command line. Only for the user's own status line command. */
export function runShell(line, options = {}) {
  return run(line, [], { timeoutMs: 1500, ...options, shell: true });
}

function run(program, args, { timeoutMs = 60_000, input, cwd, env, shell }) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    let timer = null;
    let child;
    const finish = (extra) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve({ stdout, stderr, timedOut, ...extra });
    };
    try {
      child = spawn(program, args, { cwd, env, shell, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (error) {
      finish({ code: null, error, stderr: String(error.message) });
      return;
    }
    timer = setTimeout(() => {
      timedOut = true;
      child.kill();
      child.stdout.destroy();
      child.stderr.destroy();
      finish({ code: null });
    }, timeoutMs);
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (error) => finish({ code: null, error, stderr: stderr || String(error.message) }));
    child.on('close', (code) => finish({ code }));
    child.stdin.on('error', () => {});
    child.stdin.end(input ?? '');
  });
}
```

`plugins/claude-leader/lib/locate.mjs`:

```js
import fs from 'node:fs';
import path from 'node:path';
import { homeDir } from './platform.mjs';
import { runCommand } from './proc.mjs';

export const MIN_AGY_VERSION = '1.5.19';

/** Places agy may live, in the order the spec gives (section 6). */
export function agyCandidates({ env = process.env, platform = process.platform, home = homeDir(env) } = {}) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const exe = platform === 'win32' ? 'agy.exe' : 'agy';
  const sep = platform === 'win32' ? ';' : ':';
  const out = [];
  for (const dir of String(env.PATH ?? env.Path ?? '').split(sep)) {
    if (dir) out.push({ path: p.join(dir, exe), source: 'PATH' });
  }
  out.push({ path: p.join(home, '.local', 'bin', exe), source: 'installer' });
  out.push({ path: p.join(home, '.gemini', 'bin', exe), source: 'ide-extension' });
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA || p.join(home, 'AppData', 'Local');
    out.push({ path: p.join(local, 'agy', 'bin', exe), source: 'installer' });
  }
  return out;
}

/** The agy to run, as a command array, or null when none is installed. */
export function resolveAgy({ env = process.env, platform = process.platform, home = homeDir(env), config = {}, exists = fs.existsSync } = {}) {
  if (env.CLAUDE_LEADER_AGY_CMD) {
    try {
      const cmd = JSON.parse(env.CLAUDE_LEADER_AGY_CMD);
      if (Array.isArray(cmd) && cmd.length) return { command: cmd.map(String), source: 'env' };
    } catch { /* ignore a malformed override */ }
  }
  if (Array.isArray(config.agyCommand) && config.agyCommand.length) return { command: config.agyCommand.map(String), source: 'config' };
  if (typeof config.agyPath === 'string' && exists(config.agyPath)) return { command: [config.agyPath], source: 'config' };
  for (const candidate of agyCandidates({ env, platform, home })) {
    if (exists(candidate.path)) return { command: [candidate.path], source: candidate.source };
  }
  return null;
}

export function compareVersions(a, b) {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

export async function agyVersion(agy, { env } = {}) {
  const r = await runCommand(agy.command, ['--version'], { timeoutMs: 15_000, env });
  const m = /(\d+\.\d+\.\d+)/.exec(r.stdout);
  return r.code === 0 && m ? m[1] : null;
}

/** The official installer (getting-started docs, 2026-11-28). Run only after the user agrees. */
export function installerCommand(platform = process.platform) {
  if (platform === 'win32') {
    const display = 'irm https://antigravity.google/cli/install.ps1 | iex';
    return { command: ['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', display], display };
  }
  const display = 'curl -fsSL https://antigravity.google/cli/install.sh | bash';
  return { command: ['bash', '-c', display], display };
}
```

- [ ] **Step 5: Run the tests and see them pass**

Run: `node --test tests/proc.test.mjs tests/locate.test.mjs`
Expected: 12 tests pass.

- [ ] **Step 6: Commit**

```bash
git add plugins/claude-leader/lib/proc.mjs plugins/claude-leader/lib/locate.mjs tests/fixtures/fake-agy.mjs tests/helpers.mjs tests/proc.test.mjs tests/locate.test.mjs
git commit -F - <<'EOF'
Finds the Antigravity command-line tool wherever it was installed, whether by its own installer, by the editor extension, or on the system path, on macOS, Linux and Windows.

**Features:**
- Claude Leader finds Antigravity's command-line tool without any setup
- Slow or missing programs can no longer hang Claude Leader

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 5: Reading and caching quota

**Files:**

- Create: `plugins/claude-leader/lib/quota.mjs`, `tests/fixtures/usage-account.json`, `tests/fixtures/usage-low.json`
- Test: `tests/quota.test.mjs`

**Interfaces:**

- Consumes: `runCommand` (Task 4), and `readJson` and `writeJsonAtomic` (Task 3).
- Produces:
  - `parseUsage(top) → Group[]`. A `Group` is `{ key, label, short, models: string[], h5: Bucket|null, weekly: Bucket|null }`, and a `Bucket` is `{ remaining: number(0..1)|null, resetAt: ISO string|null }`. Known groups are `gemini` (`Gemini`, `Gem`) and `3p` (`Claude+GPT`, `C+G`).
  - `readUsage(agy, { timeoutMs, cwd, env }) → Promise<{ status: 'ok', groups } | { status: 'api-key' } | { status: 'error', error: string }>`
  - `cacheFile(dir)`
  - `loadQuota(dir) → Cache | null`
  - `recordQuota(dir, result, now?) → Cache`. A `Cache` is `{ schemaVersion: 1, mode: 'account'|'api-key'|'unknown', readAt: ISO|null, lastAttemptAt: ISO, groups: Group[], lastError: { at, message } | null }`.
  - `ageMs(cache, now?) → number`, which is `Infinity` when the cache was never read.

- [ ] **Step 1: Add the fixtures**

`tests/fixtures/usage-account.json` is the real output of `agy -p /usage --output-format json` from 2026-11-28, on one line:

```json
{"conversation_id":"","status":"SUCCESS","response":"Gemini Models\tWeekly Limit Remaining\t54%\t2026-12-04T14:10:53Z\n","duration_seconds":0,"num_turns":0,"usage":{"input_tokens":0,"output_tokens":0,"thinking_tokens":0,"cache_read_tokens":0,"total_tokens":0},"command":{"name":"usage","data":{"description":"Within each group, models share a weekly limit and a 5-hour limit.","groups":[{"name":"Gemini Models","description":"Models within this group: Gemini 4 Neon, Gemini 4 Carbon, Gemini 4 Argon, Gemini 4 Hydrogen, Orchestrator (Neon), Orchestrator (Carbon), Orchestrator (Argon), Gemini 3.8 Flash","buckets":[{"id":"gemini-weekly","name":"Weekly Limit Remaining","description":"You have used some of your weekly limit, it will fully refresh in 5 days, 21 hours.","window":"weekly","remaining_fraction":0.5421816110610962,"reset_time":"2026-12-04T14:10:53Z"},{"id":"gemini-5h","name":"Five Hour Limit Remaining","description":"You have used some of your 5-hour limit, it will fully refresh in 2 hours, 39 minutes.","window":"5h","remaining_fraction":0.9993739128112793,"reset_time":"2026-11-28T19:06:09Z"}]},{"name":"Claude and GPT models","description":"Models within this group: Claude Opus 5.5, Claude Sonnet 5.5, GPT-OSS 120B","buckets":[{"id":"3p-weekly","name":"Weekly Limit Remaining","window":"weekly","remaining_fraction":1,"reset_time":"1970-01-01T00:00:00Z"},{"id":"3p-5h","name":"Five Hour Limit Remaining","window":"5h","remaining_fraction":1,"reset_time":"1970-01-01T00:00:00Z"}]}]}}}
```

`tests/fixtures/usage-low.json` has the same shape, with Gemini at 25% (5-hour) and 12% (weekly):

```json
{"conversation_id":"","status":"SUCCESS","response":"","duration_seconds":0,"num_turns":0,"usage":{"input_tokens":0,"output_tokens":0,"thinking_tokens":0,"cache_read_tokens":0,"total_tokens":0},"command":{"name":"usage","data":{"description":"","groups":[{"name":"Gemini Models","description":"Models within this group: Gemini 4 Neon, Gemini 4 Carbon, Gemini 4 Hydrogen","buckets":[{"id":"gemini-weekly","name":"Weekly Limit Remaining","window":"weekly","remaining_fraction":0.12,"reset_time":"2026-12-04T14:10:53Z"},{"id":"gemini-5h","name":"Five Hour Limit Remaining","window":"5h","remaining_fraction":0.25,"reset_time":"2026-11-28T19:06:09Z"}]},{"name":"Claude and GPT models","description":"Models within this group: Claude Opus 5.5, Claude Sonnet 5.5","buckets":[{"id":"3p-weekly","name":"Weekly Limit Remaining","window":"weekly","remaining_fraction":1,"reset_time":"1970-01-01T00:00:00Z"},{"id":"3p-5h","name":"Five Hour Limit Remaining","window":"5h","remaining_fraction":1,"reset_time":"1970-01-01T00:00:00Z"}]}]}}}
```

- [ ] **Step 2: Write the failing tests**

`tests/quota.test.mjs`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseUsage, readUsage, recordQuota, loadQuota, cacheFile, ageMs } from '../plugins/claude-leader/lib/quota.mjs';
import { root, fakeAgy } from './helpers.mjs';

const fixture = (name) => JSON.parse(fs.readFileSync(path.join(root, 'tests', 'fixtures', name), 'utf8'));
const agy = { command: [process.execPath, fakeAgy] };
const envWith = (mode) => ({ ...process.env, FAKE_AGY_MODE: mode, FAKE_AGY_LOG: '' });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'qaid-quota-'));

test('parseUsage reads both groups from real agy output', () => {
  const [gemini, thirdParty] = parseUsage(fixture('usage-account.json'));
  assert.equal(gemini.key, 'gemini');
  assert.equal(gemini.label, 'Gemini');
  assert.equal(gemini.short, 'Gem');
  assert.ok(gemini.models.includes('Gemini 4 Neon'));
  assert.equal(gemini.h5.remaining, 0.9993739128112793);
  assert.equal(gemini.weekly.resetAt, '2026-12-04T14:10:53.000Z');
  assert.equal(thirdParty.key, '3p');
  assert.equal(thirdParty.label, 'Claude+GPT');
  assert.equal(thirdParty.h5.remaining, 1);
});

test('a bucket that was never used has no reset time', () => {
  const [, thirdParty] = parseUsage(fixture('usage-account.json'));
  assert.equal(thirdParty.h5.resetAt, null);
  assert.equal(thirdParty.weekly.resetAt, null);
});

test('parseUsage clamps odd fractions, treats missing ones as unknown, and rejects output without groups', () => {
  const top = { command: { data: { groups: [{ name: 'X Models', buckets: [
    { id: 'x-5h', window: '5h', remaining_fraction: 1.7 },
    { id: 'x-weekly', window: 'weekly' },
  ] }] } } };
  const [g] = parseUsage(top);
  assert.equal(g.key, 'x');
  assert.equal(g.label, 'X Models');
  assert.equal(g.h5.remaining, 1);
  assert.equal(g.weekly.remaining, null);
  assert.throws(() => parseUsage({ command: {} }), /no quota groups/);
});

test('readUsage returns groups when signed in', async () => {
  const r = await readUsage(agy, { env: envWith('account') });
  assert.equal(r.status, 'ok');
  assert.equal(r.groups.length, 2);
});

test('readUsage recognises API-key mode by exit code 2', async () => {
  assert.deepEqual(await readUsage(agy, { env: envWith('api-key') }), { status: 'api-key' });
});

test('readUsage reports sign-in errors, non-JSON output and timeouts as errors', async () => {
  const signedOut = await readUsage(agy, { env: envWith('signed-out') });
  assert.equal(signedOut.status, 'error');
  assert.match(signedOut.error, /not signed in/);
  assert.equal((await readUsage(agy, { env: envWith('garbage') })).status, 'error');
  const slow = await readUsage(agy, { env: envWith('slow'), timeoutMs: 500 });
  assert.equal(slow.status, 'error');
  assert.match(slow.error, /in time/);
});

test('recordQuota keeps the last good groups when a later read fails', () => {
  const dir = tmp();
  const groups = parseUsage(fixture('usage-account.json'));
  recordQuota(dir, { status: 'ok', groups }, Date.parse('2026-11-28T10:00:00Z'));
  const after = recordQuota(dir, { status: 'error', error: 'boom' }, Date.parse('2026-11-28T10:05:00Z'));
  assert.equal(after.mode, 'account');
  assert.equal(after.readAt, '2026-11-28T10:00:00.000Z');
  assert.equal(after.lastAttemptAt, '2026-11-28T10:05:00.000Z');
  assert.equal(after.groups.length, 2);
  assert.deepEqual(after.lastError, { at: '2026-11-28T10:05:00.000Z', message: 'boom' });
  assert.deepEqual(loadQuota(dir), after);
});

test('recordQuota records API-key mode with no groups', () => {
  const c = recordQuota(tmp(), { status: 'api-key' });
  assert.equal(c.mode, 'api-key');
  assert.deepEqual(c.groups, []);
});

test('loadQuota ignores a corrupt cache and ageMs is Infinity without a read', () => {
  const dir = tmp();
  fs.writeFileSync(cacheFile(dir), '{ broken');
  assert.equal(loadQuota(dir), null);
  assert.equal(ageMs(null), Infinity);
  assert.equal(ageMs({ readAt: '2026-11-28T10:00:00Z' }, Date.parse('2026-11-28T10:01:00Z')), 60_000);
});
```

- [ ] **Step 3: Run the tests and see them fail**

Run: `node --test tests/quota.test.mjs`
Expected: FAIL with `Cannot find module` for `lib/quota.mjs`.

- [ ] **Step 4: Write the module**

`plugins/claude-leader/lib/quota.mjs`:

```js
import path from 'node:path';
import { runCommand } from './proc.mjs';
import { readJson, writeJsonAtomic } from './state.mjs';

const LABELS = { gemini: 'Gemini', '3p': 'Claude+GPT' };
const SHORT = { gemini: 'Gem', '3p': 'C+G' };

function fraction(value) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : null;
}

/** agy reports 1970-01-01 for a bucket that was never used: no reset is pending. */
function resetTime(value) {
  const t = Date.parse(value ?? '');
  return Number.isFinite(t) && t > 0 ? new Date(t).toISOString() : null;
}

function groupKey(group, buckets) {
  const id = buckets.map((b) => b.id).find((x) => typeof x === 'string' && x.includes('-'));
  if (id) return id.slice(0, id.lastIndexOf('-'));
  return String(group.name ?? 'group').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'group';
}

function modelNames(description) {
  const m = /:\s*(.+)$/.exec(String(description ?? ''));
  return m ? m[1].split(',').map((s) => s.trim()).filter(Boolean) : [];
}

/** Normalize the parsed JSON of `agy -p /usage --output-format json`. */
export function parseUsage(top) {
  const groups = top?.command?.data?.groups;
  if (!Array.isArray(groups)) throw new Error('agy /usage output has no quota groups');
  return groups.map((group) => {
    const buckets = Array.isArray(group.buckets) ? group.buckets : [];
    const pick = (window) => {
      const b = buckets.find((x) => x.window === window);
      return b ? { remaining: fraction(b.remaining_fraction), resetAt: resetTime(b.reset_time) } : null;
    };
    const key = groupKey(group, buckets);
    const name = String(group.name ?? key);
    return {
      key,
      label: LABELS[key] ?? name,
      short: SHORT[key] ?? name.slice(0, 6),
      models: modelNames(group.description),
      h5: pick('5h'),
      weekly: pick('weekly'),
    };
  });
}

function firstLine(text) {
  return String(text ?? '').split(/\r?\n/).map((s) => s.trim()).find(Boolean) ?? '';
}

/** Read quota from agy. Costs no model tokens. Never throws. */
export async function readUsage(agy, { timeoutMs = 30_000, cwd, env } = {}) {
  const args = ['-p', '/usage', '--output-format', 'json', '--print-timeout', `${Math.ceil(timeoutMs / 1000)}s`];
  const r = await runCommand(agy.command, args, { timeoutMs, cwd, env });
  if (r.timedOut) return { status: 'error', error: 'agy did not answer /usage in time' };
  if (r.code === 2) return { status: 'api-key' };
  if (r.code !== 0) return { status: 'error', error: firstLine(r.stderr) || firstLine(r.stdout) || `agy exited with code ${r.code}` };
  let top;
  try { top = JSON.parse(r.stdout); }
  catch { return { status: 'error', error: 'agy /usage did not return JSON' }; }
  if (top?.status && top.status !== 'SUCCESS') return { status: 'error', error: firstLine(top.error ?? top.response) || `agy reported ${top.status}` };
  try { return { status: 'ok', groups: parseUsage(top) }; }
  catch (e) { return { status: 'error', error: e.message }; }
}

export const cacheFile = (dir) => path.join(dir, 'quota-cache.json');

export function loadQuota(dir) {
  const c = readJson(cacheFile(dir));
  return c && c.schemaVersion === 1 && Array.isArray(c.groups) ? c : null;
}

/** Save a read result. A failed read keeps the last good groups and records the error. */
export function recordQuota(dir, result, now = Date.now()) {
  const at = new Date(now).toISOString();
  const prev = loadQuota(dir);
  let next;
  if (result.status === 'ok') {
    next = { schemaVersion: 1, mode: 'account', readAt: at, lastAttemptAt: at, groups: result.groups, lastError: null };
  } else if (result.status === 'api-key') {
    next = { schemaVersion: 1, mode: 'api-key', readAt: at, lastAttemptAt: at, groups: [], lastError: null };
  } else {
    next = {
      schemaVersion: 1,
      mode: prev?.mode ?? 'unknown',
      readAt: prev?.readAt ?? null,
      lastAttemptAt: at,
      groups: prev?.groups ?? [],
      lastError: { at, message: String(result.error ?? 'unknown error') },
    };
  }
  writeJsonAtomic(cacheFile(dir), next);
  return next;
}

export function ageMs(cache, now = Date.now()) {
  const t = Date.parse(cache?.readAt ?? '');
  return Number.isFinite(t) ? now - t : Infinity;
}
```

- [ ] **Step 5: Run the tests and see them pass**

Run: `node --test tests/quota.test.mjs`
Expected: 9 tests pass.

- [ ] **Step 6: Commit**

```bash
git add plugins/claude-leader/lib/quota.mjs tests/fixtures/usage-account.json tests/fixtures/usage-low.json tests/quota.test.mjs
git commit -F - <<'EOF'
Reads the five-hour and weekly Antigravity quota for each model group without spending any tokens, and remembers the last good reading.

**Features:**
- Claude Leader knows how much Antigravity quota is left in each model group and when it resets
- A failed reading keeps the last good numbers instead of losing them

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 6: Quota texts

**Files:**

- Create: `plugins/claude-leader/lib/format.mjs`
- Test: `tests/format.test.mjs`

**Interfaces:**

- Consumes: the `Cache` and `Group` shapes from Task 5.
- Produces:
  - `FULL = 0.999`
  - `pct(x) → string`
  - `countdown(resetAt, now?) → string|null`
  - `ago(iso, now?) → string`
  - `bar(x) → string` (10 cells)
  - `groupSummary(group, now, color) → string`
  - `statusSegment(cache, now?, { color? }) → string`
  - `usageReport(cache, now?) → string`
  - `lowWarnings(cache, now?, threshold = 0.2) → string[]`
  - `sessionNotice(cache, now?) → { line: string, warnings: string[] }`

- [ ] **Step 1: Write the failing tests**

`tests/format.test.mjs`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pct, countdown, ago, bar, statusSegment, usageReport, lowWarnings, sessionNotice } from '../plugins/claude-leader/lib/format.mjs';
import { parseUsage } from '../plugins/claude-leader/lib/quota.mjs';
import { root } from './helpers.mjs';

const NOW = Date.parse('2026-11-28T16:27:00Z');
const cacheFrom = (name, extra = {}) => ({
  schemaVersion: 1,
  mode: 'account',
  readAt: '2026-11-28T16:25:00.000Z',
  lastAttemptAt: '2026-11-28T16:25:00.000Z',
  lastError: null,
  groups: parseUsage(JSON.parse(fs.readFileSync(path.join(root, 'tests', 'fixtures', name), 'utf8'))),
  ...extra,
});

test('pct rounds down without floating point surprises', () => {
  assert.equal(pct(0.5421816), '54%');
  assert.equal(pct(0.29), '29%');
  assert.equal(pct(1), '100%');
  assert.equal(pct(null), '?');
});

test('countdown shows days and hours, hours and minutes, or minutes', () => {
  assert.equal(countdown('2026-12-04T14:10:53Z', NOW), '5d 21h');
  assert.equal(countdown('2026-11-28T19:06:09Z', NOW), '2h 40m');
  assert.equal(countdown('2026-11-28T16:30:00Z', NOW), '3m');
  assert.equal(countdown('2026-11-28T16:00:00Z', NOW), 'now');
  assert.equal(countdown(null, NOW), null);
});

test('ago describes the age of a reading', () => {
  assert.equal(ago('2026-11-28T16:26:30Z', NOW), 'just now');
  assert.equal(ago('2026-11-28T16:25:00Z', NOW), '2m ago');
  assert.equal(ago(null, NOW), 'never');
});

test('bar fills ten cells', () => {
  assert.equal(bar(0.54), '█████░░░░░');
  assert.equal(bar(null), '░░░░░░░░░░');
});

test('the status segment shows each group, the nearest reset, and "full" for untouched groups', () => {
  assert.equal(statusSegment(cacheFrom('usage-account.json'), NOW, { color: false }), 'AG Gem 5h 99% wk 54% ↻5d 21h │ C+G full');
});

test('the status segment colors low numbers red and yellow', () => {
  const s = statusSegment(cacheFrom('usage-low.json'), NOW, { color: true });
  assert.ok(s.includes('\x1b[33m25%\x1b[0m'), 'yellow below 30%');
  assert.ok(s.includes('\x1b[31m12%\x1b[0m'), 'red below 15%');
});

test('the status segment covers missing, API-key, failed and old readings', () => {
  assert.equal(statusSegment(null, NOW), 'AG …');
  assert.equal(statusSegment({ mode: 'api-key', groups: [] }, NOW), 'AG api-key');
  assert.equal(statusSegment({ mode: 'unknown', groups: [], readAt: null, lastError: { at: '2026-11-28T16:26:00Z', message: 'x' } }, NOW), 'AG ⚠ /claude-leader:doctor');
  const old = cacheFrom('usage-account.json', { readAt: '2026-11-28T15:00:00.000Z', lastError: { at: '2026-11-28T16:00:00.000Z', message: 'x' } });
  assert.ok(statusSegment(old, NOW, { color: false }).endsWith(' (old) ⚠'));
});

test('the usage report lists both windows per group and says "full" instead of a 1970 reset', () => {
  const text = usageReport(cacheFrom('usage-account.json'), NOW);
  assert.match(text, /^Antigravity quota · read 2m ago/);
  assert.match(text, /Gemini\s+5-hour\s+██████████ 99%\s+resets in 2h 40m/);
  assert.match(text, /weekly\s+█████░░░░░ 54%\s+resets in 5d 21h/);
  assert.match(text, /Claude\+GPT\s+5-hour\s+██████████ 100%\s+full/);
  assert.doesNotMatch(text, /1970|resets in now/);
});

test('the usage report explains a missing reading, API-key mode and a failed refresh', () => {
  assert.match(usageReport(null, NOW), /No Antigravity quota has been read yet/);
  assert.match(usageReport({ mode: 'api-key', groups: [] }, NOW), /Gemini API key/);
  const failed = cacheFrom('usage-account.json', { lastError: { at: '2026-11-28T16:26:00.000Z', message: 'not signed in' } });
  assert.match(usageReport(failed, NOW), /Last refresh failed 1m ago: not signed in/);
});

test('low warnings name each bucket under 20%', () => {
  assert.deepEqual(lowWarnings(cacheFrom('usage-low.json'), NOW), ['Gemini weekly quota is at 12%, resets in 5d 21h']);
  assert.deepEqual(lowWarnings(cacheFrom('usage-account.json'), NOW), []);
});

test('the session notice is one line, with warnings when quota is low', () => {
  assert.equal(sessionNotice(cacheFrom('usage-account.json'), NOW).line, 'Antigravity quota: Gem 5h 99% wk 54% ↻5d 21h │ C+G full');
  assert.match(sessionNotice(cacheFrom('usage-low.json'), NOW).line, / · Low: Gemini weekly quota is at 12%/);
  assert.match(sessionNotice(null, NOW).line, /unavailable \(not read yet\)\. Run \/claude-leader:doctor/);
  assert.match(sessionNotice({ mode: 'api-key', groups: [] }, NOW).line, /not available with a Gemini API key/);
});
```

- [ ] **Step 2: Run the tests and see them fail**

Run: `node --test tests/format.test.mjs`
Expected: FAIL with `Cannot find module` for `lib/format.mjs`.

- [ ] **Step 3: Write the module**

`plugins/claude-leader/lib/format.mjs`:

```js
const RED = '\x1b[31m';
const YELLOW = '\x1b[33m';
const RESET = '\x1b[0m';
const WINDOW_NAMES = { h5: '5-hour', weekly: 'weekly' };

/** At or above this fraction a bucket counts as full. */
export const FULL = 0.999;

export function pct(x) {
  return x == null ? '?' : `${Math.floor(Math.round(x * 10000) / 100)}%`;
}

export function countdown(resetAt, now = Date.now()) {
  if (!resetAt) return null;
  const mins = Math.ceil((Date.parse(resetAt) - now) / 60_000);
  if (!(mins > 0)) return 'now';
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m`;
}

export function ago(iso, now = Date.now()) {
  const t = Date.parse(iso ?? '');
  if (!Number.isFinite(t)) return 'never';
  const mins = Math.floor((now - t) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const h = Math.floor(mins / 60);
  return h < 48 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
}

export function bar(x) {
  const filled = x == null ? 0 : Math.round(x * 10);
  return '█'.repeat(filled) + '░'.repeat(10 - filled);
}

function paint(text, x, color) {
  if (!color || x == null) return text;
  if (x < 0.15) return RED + text + RESET;
  if (x < 0.3) return YELLOW + text + RESET;
  return text;
}

const bucketsOf = (g) => [['h5', g.h5], ['weekly', g.weekly]].filter(([, b]) => b);

function isFull(g) {
  const bs = bucketsOf(g);
  return bs.length > 0 && bs.every(([, b]) => b.remaining != null && b.remaining >= FULL);
}

function lowest(g) {
  return bucketsOf(g).map(([, b]) => b).filter((b) => b.remaining != null).sort((a, b) => a.remaining - b.remaining)[0] ?? null;
}

export function groupSummary(g, now, color) {
  if (isFull(g)) return `${g.short} full`;
  const short = { h5: '5h', weekly: 'wk' };
  const parts = bucketsOf(g).map(([w, b]) => `${short[w]} ${paint(pct(b.remaining), b.remaining, color)}`);
  const low = lowest(g);
  const cd = low && low.remaining < FULL ? countdown(low.resetAt, now) : null;
  return `${g.short} ${parts.join(' ')}${cd ? ` ↻${cd}` : ''}`;
}

/** The text after "AG" in the status line. */
export function statusSegment(cache, now = Date.now(), { color = true } = {}) {
  if (!cache) return 'AG …';
  if (cache.mode === 'api-key') return 'AG api-key';
  if (!cache.groups?.length) return cache.lastError ? 'AG ⚠ /claude-leader:doctor' : 'AG …';
  let text = `AG ${cache.groups.map((g) => groupSummary(g, now, color)).join(' │ ')}`;
  const readAt = Date.parse(cache.readAt ?? '');
  if (Number.isFinite(readAt) && now - readAt > 30 * 60_000) text += ' (old)';
  if (cache.lastError && !(Date.parse(cache.lastError.at) <= readAt)) text += ' ⚠';
  return text;
}

export function usageReport(cache, now = Date.now()) {
  if (!cache) return 'No Antigravity quota has been read yet. Run /claude-leader:doctor to check the setup.';
  if (cache.mode === 'api-key') return "Antigravity is connected with a Gemini API key, which has no account quota to show. Check the key's usage in Google AI Studio.";
  const lines = [cache.readAt ? `Antigravity quota · read ${ago(cache.readAt, now)}` : 'Antigravity quota'];
  const width = Math.max(6, ...cache.groups.map((g) => g.label.length)) + 2;
  for (const g of cache.groups) {
    bucketsOf(g).forEach(([w, b], i) => {
      const head = (i === 0 ? g.label : '').padEnd(width);
      const when = b.resetAt ? `resets in ${countdown(b.resetAt, now)}` : (b.remaining != null && b.remaining >= FULL ? 'full' : '');
      lines.push(`${head}${WINDOW_NAMES[w].padEnd(8)}${bar(b.remaining)} ${pct(b.remaining).padEnd(5)} ${when}`.trimEnd());
    });
  }
  if (cache.lastError) lines.push(`Last refresh failed ${ago(cache.lastError.at, now)}: ${cache.lastError.message}`);
  return lines.join('\n');
}

export function lowWarnings(cache, now = Date.now(), threshold = 0.2) {
  const out = [];
  for (const g of cache?.groups ?? []) {
    for (const [w, b] of bucketsOf(g)) {
      if (b.remaining != null && b.remaining < threshold) {
        const cd = countdown(b.resetAt, now);
        out.push(`${g.label} ${WINDOW_NAMES[w]} quota is at ${pct(b.remaining)}${cd ? `, resets in ${cd}` : ''}`);
      }
    }
  }
  return out;
}

export function sessionNotice(cache, now = Date.now()) {
  if (cache?.mode === 'api-key') return { line: 'Antigravity quota: not available with a Gemini API key.', warnings: [] };
  if (!cache?.groups?.length) {
    const why = cache?.lastError?.message ?? 'not read yet';
    return { line: `Antigravity quota: unavailable (${why}). Run /claude-leader:doctor.`, warnings: [] };
  }
  const warnings = lowWarnings(cache, now);
  const summary = statusSegment(cache, now, { color: false }).replace(/^AG /, '');
  return { line: `Antigravity quota: ${summary}${warnings.length ? ` · Low: ${warnings.join('; ')}` : ''}`, warnings };
}
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `node --test tests/format.test.mjs`
Expected: 11 tests pass.

- [ ] **Step 5: Commit**

```bash
git add plugins/claude-leader/lib/format.mjs tests/format.test.mjs
git commit -F - <<'EOF'
Turns quota readings into short texts for the status line, the start of a session and the full report, with countdowns to each reset.

**Features:**
- Quota shows as short percentages with the time until the next reset
- Low quota is colored yellow below 30% and red below 15%

**Fixes:**
- An untouched quota group shows as full instead of a reset date in 1970

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 7: The `qaid` CLI with `usage` and `refresh`

**Files:**

- Create: `plugins/claude-leader/lib/refresh.mjs`, `plugins/claude-leader/lib/cli.mjs`, `plugins/claude-leader/bin/qaid.mjs`
- Test: `tests/cli-usage.test.mjs`

**Interfaces:**

- Consumes: `stateDir`, `pluginRoot`, `readJson`, `tryLock`, `unlock`, `resolveAgy`, `readUsage`, `recordQuota`, `loadQuota`, and `usageReport`.
- Produces:
  - `loadConfig(env?) → object` (from `refresh.mjs`)
  - `refreshQuota({ env, timeoutMs }) → Promise<Cache>` (from `refresh.mjs`)
  - `main(argv: string[], env?) → Promise<number>` (from `cli.mjs`). It looks up handlers in the `COMMANDS` table. Each handler takes `{ args: string[], flags: Set<string>, env }` and returns an exit code. Tasks 8–10 add `hook`, `statusline`, `doctor`, `install-agy` and `update-agy` to this table.
  - Exit code `64` for an unknown command.

- [ ] **Step 1: Write the failing tests**

`tests/cli-usage.test.mjs`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox, qaid, agyCalls } from './helpers.mjs';

test('usage before any reading says how to start', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const r = qaid(['usage'], { env: s.env });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /No Antigravity quota has been read yet/);
  assert.equal(agyCalls(s.logFile).length, 0);
});

test('usage --refresh reads quota, prints the report and saves the cache', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const r = qaid(['usage', '--refresh'], { env: s.env });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /Gemini\s+5-hour/);
  assert.match(r.stdout, /54%/);
  assert.match(r.stdout, /full/);
  assert.ok(fs.existsSync(path.join(s.stateDir, 'quota-cache.json')));
  assert.deepEqual(agyCalls(s.logFile)[0].slice(0, 4), ['-p', '/usage', '--output-format', 'json']);
});

test('usage --json prints the cache', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  qaid(['refresh'], { env: s.env });
  const cache = JSON.parse(qaid(['usage', '--json'], { env: s.env }).stdout);
  assert.equal(cache.mode, 'account');
  assert.equal(cache.groups.length, 2);
});

test('a failed refresh is reported, not thrown', (t) => {
  const s = sandbox({ FAKE_AGY_MODE: 'signed-out' }); t.after(s.cleanup);
  const r = qaid(['usage', '--refresh'], { env: s.env });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /Last refresh failed just now: Error: not signed in/);
});

test('API-key mode is explained', (t) => {
  const s = sandbox({ FAKE_AGY_MODE: 'api-key' }); t.after(s.cleanup);
  assert.match(qaid(['usage', '--refresh'], { env: s.env }).stdout, /Gemini API key/);
});

test('refresh does nothing while another refresh holds the lock', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  fs.mkdirSync(s.stateDir, { recursive: true });
  fs.writeFileSync(path.join(s.stateDir, 'refresh.lock'), '1');
  assert.equal(qaid(['refresh'], { env: s.env }).code, 0);
  assert.equal(agyCalls(s.logFile).length, 0);
});

test('help, version and unknown commands', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  assert.match(qaid([], { env: s.env }).stdout, /Usage:/);
  assert.equal(qaid(['version'], { env: s.env }).stdout.trim(), '0.1.0');
  assert.equal(qaid(['nope'], { env: s.env }).code, 64);
});
```

- [ ] **Step 2: Run the tests and see them fail**

Run: `node --test tests/cli-usage.test.mjs`
Expected: FAIL, with a non-zero exit and `Cannot find module` in stderr, because `bin/qaid.mjs` does not exist yet.

- [ ] **Step 3: Write the CLI**

`plugins/claude-leader/lib/refresh.mjs`:

```js
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from './platform.mjs';
import { readJson } from './state.mjs';
import { resolveAgy } from './locate.mjs';
import { readUsage, recordQuota } from './quota.mjs';

export function loadConfig(env = process.env) {
  const c = readJson(path.join(stateDir(env), 'config.json'), {});
  return c && typeof c === 'object' && !Array.isArray(c) ? c : {};
}

/** Read quota once and save it. Runs agy inside the state folder, not the user's project. */
export async function refreshQuota({ env = process.env, timeoutMs = 30_000 } = {}) {
  const dir = stateDir(env);
  fs.mkdirSync(dir, { recursive: true });
  const agy = resolveAgy({ env, config: loadConfig(env) });
  const result = agy
    ? await readUsage(agy, { timeoutMs, cwd: dir, env })
    : { status: 'error', error: 'The Antigravity CLI (agy) was not found. Run /claude-leader:doctor.' };
  return recordQuota(dir, result);
}
```

`plugins/claude-leader/lib/cli.mjs`:

```js
import path from 'node:path';
import { stateDir, pluginRoot } from './platform.mjs';
import { readJson, tryLock, unlock } from './state.mjs';
import { loadQuota } from './quota.mjs';
import { refreshQuota } from './refresh.mjs';
import { usageReport } from './format.mjs';

const HELP = `qaid (قائد): Claude Leader's bridge to Antigravity

Usage:
  qaid usage [--refresh] [--json]     Show Antigravity quota
  qaid refresh                        Read quota now and save it
  qaid statusline [install|uninstall] Print, install or remove the status line
  qaid doctor [--json]                Check the setup and say how to fix problems
  qaid install-agy [--yes]            Install the Antigravity CLI (asks first)
  qaid update-agy                     Update the Antigravity CLI
  qaid hook session-start             Run by Claude Code when a session starts
  qaid version                        Print the plugin version`;

export const out = (text) => process.stdout.write(`${text}\n`);
export const err = (text) => process.stderr.write(`${text}\n`);

const ALIASES = { '--help': 'help', '-h': 'help', '--version': 'version' };

export const COMMANDS = {
  async usage({ flags, env }) {
    const cache = flags.has('--refresh') ? await refreshQuota({ env }) : loadQuota(stateDir(env));
    out(flags.has('--json') ? JSON.stringify(cache, null, 2) : usageReport(cache));
    return 0;
  },

  async refresh({ env }) {
    const lock = path.join(stateDir(env), 'refresh.lock');
    if (!tryLock(lock, 60_000)) return 0;
    try { await refreshQuota({ env }); } finally { unlock(lock); }
    return 0;
  },

  async version() {
    const manifest = readJson(path.join(pluginRoot(), '.claude-plugin', 'plugin.json'), {}) ?? {};
    out(manifest.version ?? 'unknown');
    return 0;
  },

  async help() {
    out(HELP);
    return 0;
  },
};

export async function main(argv, env = process.env) {
  const [first = 'help', ...rest] = argv;
  const name = ALIASES[first] ?? first;
  const flags = new Set(rest.filter((a) => a.startsWith('--')));
  const args = rest.filter((a) => !a.startsWith('--'));
  const handler = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : null;
  if (!handler) {
    err(`Unknown command: ${first}\n\n${HELP}`);
    return 64;
  }
  return handler({ args, flags, env });
}
```

`plugins/claude-leader/bin/qaid.mjs`:

```js
#!/usr/bin/env node
import { main } from '../lib/cli.mjs';

process.exitCode = await main(process.argv.slice(2));
```

Make it executable:

```bash
chmod +x plugins/claude-leader/bin/qaid.mjs
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `node --test tests/cli-usage.test.mjs`
Expected: 7 tests pass.

- [ ] **Step 5: Run verify and commit**

Run: `npm run verify`
Expected: `verify passed`.

```bash
git add plugins/claude-leader/lib/refresh.mjs plugins/claude-leader/lib/cli.mjs plugins/claude-leader/bin/qaid.mjs tests/cli-usage.test.mjs
git commit -F - <<'EOF'
Adds the qaid command, which shows the Antigravity quota report and refreshes it on request.

**Features:**
- One command prints every quota group with bars, percentages and reset times
- The quota reading can be refreshed on demand, and two refreshes never run at once

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 8: Stable launcher and the session-start hook

**Files:**

- Create: `plugins/claude-leader/lib/launcher.mjs`, `plugins/claude-leader/lib/hook.mjs`, `plugins/claude-leader/hooks/hooks.json`
- Modify: `plugins/claude-leader/lib/cli.mjs` (add the `hook` command)
- Test: `tests/hook.test.mjs`

**Interfaces:**

- Consumes: `stateDir`, `pluginRoot`, `shellPath`, `readText`, `writeTextAtomic`, `loadQuota`, `ageMs`, `refreshQuota`, and `sessionNotice`.
- Produces:
  - `LAUNCHER_SOURCE: string`
  - `launcherPath(dir) → string`
  - `launcherCommand(dir, sub) → string`, which returns `node "<dir>/bin/qaid.mjs" <sub>`
  - `installLauncher(dir, root)`
  - `sessionStart({ env, now }) → Promise<{ systemMessage, hookSpecificOutput? }>`
  - The CLI command `qaid hook session-start`, which prints one JSON object.

- [ ] **Step 1: Write the failing tests**

`tests/hook.test.mjs`:

```js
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
```

- [ ] **Step 2: Run the tests and see them fail**

Run: `node --test tests/hook.test.mjs`
Expected: FAIL, because `hooks/hooks.json` is missing (ENOENT) and `hook` is an unknown command (exit 64).

- [ ] **Step 3: Write the launcher, the hook and the hook manifest**

`plugins/claude-leader/lib/launcher.mjs`:

```js
import path from 'node:path';
import { shellPath } from './platform.mjs';
import { readText, writeTextAtomic } from './state.mjs';

/** Runs the CLI of the plugin version named in ../plugin-root.txt. Written into the state folder. */
export const LAUNCHER_SOURCE = `#!/usr/bin/env node
// Claude Leader launcher, written by the plugin's startup hook. Do not edit.
// It runs the CLI of the plugin version recorded in ../plugin-root.txt, so the
// status line and commands keep working when the plugin updates to a new folder.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const stateDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const command = process.argv[2];
let root = '';
try { root = fs.readFileSync(path.join(stateDir, 'plugin-root.txt'), 'utf8').trim(); } catch {}
const cli = root ? path.join(root, 'lib', 'cli.mjs') : '';
if (!cli || !fs.existsSync(cli)) {
  if (command === 'statusline') { console.log('AG ?'); process.exit(0); }
  console.error('Claude Leader is not set up yet. Start a new Claude Code session so its startup hook can run, then try again.');
  process.exit(1);
}
const { main } = await import(pathToFileURL(cli).href);
process.exitCode = await main(process.argv.slice(2));
`;

export function launcherPath(dir) {
  return path.join(dir, 'bin', 'qaid.mjs');
}

/** The shell command that runs the launcher, with forward slashes on every OS. */
export function launcherCommand(dir, sub) {
  return `node "${shellPath(launcherPath(dir))}" ${sub}`;
}

/** Point the launcher at `root` and (re)write it when its source changed. */
export function installLauncher(dir, root) {
  const rootFile = path.join(dir, 'plugin-root.txt');
  if (readText(rootFile)?.trim() !== root) writeTextAtomic(rootFile, `${root}\n`);
  if (readText(launcherPath(dir)) !== LAUNCHER_SOURCE) writeTextAtomic(launcherPath(dir), LAUNCHER_SOURCE);
}
```

`plugins/claude-leader/lib/hook.mjs`:

```js
import { stateDir, pluginRoot } from './platform.mjs';
import { loadQuota, ageMs } from './quota.mjs';
import { refreshQuota } from './refresh.mjs';
import { installLauncher } from './launcher.mjs';
import { sessionNotice } from './format.mjs';

const REUSE_MS = 2 * 60_000;

/** SessionStart output. Never throws: a failure becomes a message, never a blocked session. */
export async function sessionStart({ env = process.env, now = Date.now } = {}) {
  try {
    const dir = stateDir(env);
    installLauncher(dir, pluginRoot());
    let cache = loadQuota(dir);
    if (ageMs(cache, now()) > REUSE_MS) cache = await refreshQuota({ env, timeoutMs: 10_000 });
    const { line } = sessionNotice(cache, now());
    return {
      systemMessage: line,
      hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: `Claude Leader: ${line}` },
    };
  } catch (e) {
    return { systemMessage: `Claude Leader: the startup check failed (${e.message}). Run /claude-leader:doctor.` };
  }
}
```

`plugins/claude-leader/hooks/hooks.json`:

```json
{
  "hooks": {
    "SessionStart": [
      {
        "matcher": "startup|resume|clear|compact",
        "hooks": [
          {
            "type": "command",
            "command": "node \"${CLAUDE_PLUGIN_ROOT}/bin/qaid.mjs\" hook session-start",
            "timeout": 20
          }
        ]
      }
    ]
  }
}
```

In `plugins/claude-leader/lib/cli.mjs`, add the import below the existing imports:

```js
import { sessionStart } from './hook.mjs';
```

Then add this entry to `COMMANDS`, after `help`:

```js
  async hook({ args, env }) {
    if (args[0] !== 'session-start') {
      err('Unknown hook. Use: qaid hook session-start');
      return 64;
    }
    out(JSON.stringify(await sessionStart({ env })));
    return 0;
  },
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `node --test tests/hook.test.mjs`
Expected: 8 tests pass.

- [ ] **Step 5: Run verify and commit**

Run: `npm run verify`
Expected: `verify passed`.

```bash
git add plugins/claude-leader/lib/launcher.mjs plugins/claude-leader/lib/hook.mjs plugins/claude-leader/hooks/hooks.json plugins/claude-leader/lib/cli.mjs tests/hook.test.mjs
git commit -F - <<'EOF'
Shows the Antigravity quota when a Claude Code session starts, and tells Claude the same numbers. A stable launcher keeps the plugin's commands working after every update.

**Features:**
- Every new session opens with one line of Antigravity quota and a warning when a group is low
- Claude knows the remaining quota from the start of the session

**Fixes:**
- Commands keep working after the plugin updates to a new version

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 9: Status line

**Files:**

- Create: `plugins/claude-leader/lib/statusline.mjs`
- Modify: `plugins/claude-leader/lib/cli.mjs` (add the `statusline` command)
- Test: `tests/statusline.test.mjs`

**Interfaces:**

- Consumes: `claudeConfigDir`, `stateDir`, `pluginRoot`, `readJson`, `readText`, `writeJsonAtomic`, `backupText`, `loadQuota`, `ageMs`, `statusSegment`, `runShell`, `launcherCommand`, and `installLauncher`.
- Produces:
  - `isClaudeLeaderStatusline(command) → boolean`
  - `shouldRefresh(cache, now?) → boolean`
  - `renderStatusline({ env, stdinText, now }) → Promise<string>`
  - `installStatusline({ env }) → { ok, message }`
  - `uninstallStatusline({ env }) → { ok, message }`
  - The CLI commands `qaid statusline`, `qaid statusline install` and `qaid statusline uninstall`.

- [ ] **Step 1: Write the failing tests**

`tests/statusline.test.mjs`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox, qaid, agyCalls, waitFor } from './helpers.mjs';

const settingsFile = (s) => path.join(s.configDir, 'settings.json');
const readSettings = (s) => JSON.parse(fs.readFileSync(settingsFile(s), 'utf8'));
const writeSettings = (s, value) => {
  fs.mkdirSync(s.configDir, { recursive: true });
  fs.writeFileSync(settingsFile(s), typeof value === 'string' ? value : JSON.stringify(value));
};
const writeCache = (s, { readAt, lastAttemptAt = readAt }) => {
  qaid(['refresh'], { env: s.env });
  const file = path.join(s.stateDir, 'quota-cache.json');
  const cache = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...cache, readAt, lastAttemptAt }));
  fs.rmSync(s.logFile, { force: true });
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('a fresh reading renders without starting agy', async (t) => {
  const s = sandbox(); t.after(s.cleanup);
  writeCache(s, { readAt: new Date().toISOString() });
  const r = qaid(['statusline'], { env: s.env, input: '{}' });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /^AG Gem 5h /);
  await sleep(1000);
  assert.equal(agyCalls(s.logFile).length, 0);
});

test('an old reading starts one background refresh', async (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const old = new Date(Date.now() - 10 * 60_000).toISOString();
  writeCache(s, { readAt: old });
  qaid(['statusline'], { env: s.env, input: '{}' });
  assert.ok(await waitFor(() => agyCalls(s.logFile).length === 1, 8000), 'background refresh ran');
});

test('retry back-off: no new refresh within a minute of a failed attempt', async (t) => {
  const s = sandbox({ FAKE_AGY_MODE: 'signed-out' }); t.after(s.cleanup);
  writeCache(s, { readAt: new Date(Date.now() - 10 * 60_000).toISOString(), lastAttemptAt: new Date().toISOString() });
  for (let i = 0; i < 3; i++) qaid(['statusline'], { env: s.env, input: '{}' });
  await sleep(1500);
  assert.equal(agyCalls(s.logFile).length, 0);
});

test('install writes the launcher command into a new settings file', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const r = qaid(['statusline', 'install'], { env: s.env });
  assert.equal(r.code, 0);
  const { statusLine } = readSettings(s);
  assert.equal(statusLine.type, 'command');
  assert.match(statusLine.command, /^node ".*claude-leader\/bin\/qaid\.mjs" statusline$/);
  assert.ok(fs.existsSync(path.join(s.stateDir, 'bin', 'qaid.mjs')));
});

test("install keeps the user's status line first and uninstall restores it", (t) => {
  const s = sandbox(); t.after(s.cleanup);
  writeSettings(s, { theme: 'dark', statusLine: { type: 'command', command: 'echo mine', padding: 2 } });
  writeCache(s, { readAt: new Date().toISOString() });
  qaid(['statusline', 'install'], { env: s.env });
  assert.equal(readSettings(s).theme, 'dark');
  assert.equal(readSettings(s).statusLine.padding, 2);
  assert.match(qaid(['statusline'], { env: s.env, input: '{}' }).stdout, /^mine │ AG Gem/);
  assert.equal(qaid(['statusline', 'uninstall'], { env: s.env }).code, 0);
  assert.deepEqual(readSettings(s).statusLine, { type: 'command', command: 'echo mine', padding: 2 });
});

test('installing twice never wraps our own status line', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  qaid(['statusline', 'install'], { env: s.env });
  assert.match(qaid(['statusline', 'install'], { env: s.env }).stdout, /already installed/);
  qaid(['statusline', 'uninstall'], { env: s.env });
  assert.equal(readSettings(s).statusLine, undefined);
});

test('settings that are not plain JSON are left byte-for-byte unchanged', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const text = '{\n  // my comment\n  "theme": "dark",\n}\n';
  writeSettings(s, text);
  const r = qaid(['statusline', 'install'], { env: s.env });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /not valid JSON/);
  assert.equal(fs.readFileSync(settingsFile(s), 'utf8'), text);
});

test('uninstall leaves a status line that is not ours alone', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  writeSettings(s, { statusLine: { type: 'command', command: 'echo mine' } });
  assert.equal(qaid(['statusline', 'uninstall'], { env: s.env }).code, 1);
  assert.equal(readSettings(s).statusLine.command, 'echo mine');
});

test("a slow user status line does not hold ours back", (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const slow = `"${process.execPath}" -e "setTimeout(() => {}, 5000)"`;
  writeSettings(s, { statusLine: { type: 'command', command: slow } });
  writeCache(s, { readAt: new Date().toISOString() });
  qaid(['statusline', 'install'], { env: s.env });
  const started = Date.now();
  const r = qaid(['statusline'], { env: s.env, input: '{}' });
  assert.ok(Date.now() - started < 4000, 'returned within 4 seconds');
  assert.match(r.stdout, /^AG Gem/);
});
```

- [ ] **Step 2: Run the tests and see them fail**

Run: `node --test tests/statusline.test.mjs`
Expected: FAIL, because `statusline` is an unknown command (exit 64).

- [ ] **Step 3: Write the module**

`plugins/claude-leader/lib/statusline.mjs`:

```js
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { claudeConfigDir, stateDir, pluginRoot } from './platform.mjs';
import { readJson, readText, writeJsonAtomic, backupText } from './state.mjs';
import { loadQuota, ageMs } from './quota.mjs';
import { statusSegment } from './format.mjs';
import { runShell } from './proc.mjs';
import { launcherCommand, installLauncher } from './launcher.mjs';

const REFRESH_AFTER_MS = 5 * 60_000;
const RETRY_AFTER_MS = 60_000;
const OURS = /claude-leader[\\/]+bin[\\/]+qaid\.mjs"?\s+statusline/;

export function isClaudeLeaderStatusline(command) {
  return typeof command === 'string' && OURS.test(command);
}

/** Refresh when the reading is over 5 minutes old and nothing was tried in the last minute. */
export function shouldRefresh(cache, now = Date.now()) {
  if (ageMs(cache, now) <= REFRESH_AFTER_MS) return false;
  const last = Date.parse(cache?.lastAttemptAt ?? '');
  return !(Number.isFinite(last) && now - last < RETRY_AFTER_MS);
}

function refreshRunning(dir, now) {
  try { return now - fs.statSync(path.join(dir, 'refresh.lock')).mtimeMs < RETRY_AFTER_MS; }
  catch { return false; }
}

function startBackgroundRefresh(env) {
  const child = spawn(process.execPath, [path.join(pluginRoot(), 'bin', 'qaid.mjs'), 'refresh'], {
    env, detached: true, stdio: 'ignore', windowsHide: true,
  });
  child.on('error', () => {});
  child.unref();
}

const statePath = (dir) => path.join(dir, 'statusline-state.json');

export async function renderStatusline({ env = process.env, stdinText = '', now = Date.now() } = {}) {
  const dir = stateDir(env);
  const cache = loadQuota(dir);
  if (shouldRefresh(cache, now) && !refreshRunning(dir, now)) startBackgroundRefresh(env);
  const ours = statusSegment(cache, now, { color: true });
  const original = readJson(statePath(dir))?.original;
  if (!original?.command || isClaudeLeaderStatusline(original.command)) return ours;
  const r = await runShell(original.command, { input: stdinText, timeoutMs: 1500, env });
  const theirs = r.stdout.split(/\r?\n/)[0].trim();
  return theirs ? `${theirs} │ ${ours}` : ours;
}

function readSettings(file) {
  const raw = readText(file);
  if (raw == null || !raw.trim()) return { raw, settings: {} };
  try {
    const parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return { raw, settings: parsed };
  } catch { /* fall through */ }
  return { raw, settings: null };
}

const invalid = (file) => ({ ok: false, message: `${file} is not valid JSON, so it was left unchanged. Fix it, then run this again.` });

export function installStatusline({ env = process.env } = {}) {
  const dir = stateDir(env);
  const file = path.join(claudeConfigDir(env), 'settings.json');
  const { raw, settings } = readSettings(file);
  if (!settings) return invalid(file);
  installLauncher(dir, pluginRoot());
  const command = launcherCommand(dir, 'statusline');
  const current = settings.statusLine;
  if (current?.command === command) return { ok: true, message: 'The Claude Leader status line is already installed.' };
  const previous = isClaudeLeaderStatusline(current?.command) ? (readJson(statePath(dir))?.original ?? null) : (current ?? null);
  if (raw != null) backupText(dir, 'settings.json', raw);
  writeJsonAtomic(statePath(dir), { schemaVersion: 1, original: previous });
  settings.statusLine = { type: 'command', command, padding: previous?.padding ?? 0 };
  writeJsonAtomic(file, settings);
  return {
    ok: true,
    message: previous
      ? 'Installed. Your existing status line still shows first, followed by Antigravity quota.'
      : 'Installed. Antigravity quota now shows in the status line.',
  };
}

export function uninstallStatusline({ env = process.env } = {}) {
  const dir = stateDir(env);
  const file = path.join(claudeConfigDir(env), 'settings.json');
  const { raw, settings } = readSettings(file);
  if (!settings) return invalid(file);
  if (!isClaudeLeaderStatusline(settings.statusLine?.command)) {
    return { ok: false, message: "The current status line is not Claude Leader's, so it was left unchanged." };
  }
  backupText(dir, 'settings.json', raw);
  const original = readJson(statePath(dir))?.original ?? null;
  if (original) settings.statusLine = original;
  else delete settings.statusLine;
  writeJsonAtomic(file, settings);
  fs.rmSync(statePath(dir), { force: true });
  return { ok: true, message: original ? 'Removed. Your previous status line is back.' : 'Removed.' };
}
```

In `plugins/claude-leader/lib/cli.mjs`, add these imports:

```js
import fs from 'node:fs';
import { renderStatusline, installStatusline, uninstallStatusline } from './statusline.mjs';
```

Then add this entry to `COMMANDS`, after `hook`:

```js
  async statusline({ args, env }) {
    if (args[0] === 'install' || args[0] === 'uninstall') {
      const result = (args[0] === 'install' ? installStatusline : uninstallStatusline)({ env });
      (result.ok ? out : err)(result.message);
      return result.ok ? 0 : 1;
    }
    let stdinText = '';
    try { if (!process.stdin.isTTY) stdinText = fs.readFileSync(0, 'utf8'); } catch { /* no stdin */ }
    const line = await renderStatusline({ env, stdinText });
    // Write synchronously and exit at once: a killed user command must not keep us alive.
    fs.writeSync(1, `${line}\n`);
    process.exit(0);
  },
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `node --test tests/statusline.test.mjs`
Expected: 9 tests pass.

- [ ] **Step 5: Run verify and commit**

Run: `npm run verify`
Expected: `verify passed`.

```bash
git add plugins/claude-leader/lib/statusline.mjs plugins/claude-leader/lib/cli.mjs tests/statusline.test.mjs
git commit -F - <<'EOF'
Adds Antigravity quota to the Claude Code status line. It keeps any status line the user already has, refreshes in the background, and can be removed again.

**Features:**
- The status line always shows the remaining Antigravity quota for each model group
- An existing status line stays and shows first

**Fixes:**
- A settings file the plugin cannot read safely is never overwritten
- A failing quota reading no longer retries more than once a minute

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 10: Doctor, install and update

**Files:**

- Create: `plugins/claude-leader/lib/doctor.mjs`
- Modify: `plugins/claude-leader/lib/cli.mjs` (add `doctor`, `install-agy` and `update-agy`)
- Test: `tests/doctor.test.mjs`

**Interfaces:**

- Consumes: `homeDir`, `stateDir`, `claudeConfigDir`, `resolveAgy`, `agyVersion`, `compareVersions`, `MIN_AGY_VERSION`, `installerCommand`, `readUsage`, `recordQuota`, `loadConfig`, `readJson`, `isClaudeLeaderStatusline`, and `runCommand`.
- Produces:
  - `findApp({ env, platform, exists }) → string|null`
  - `findIdeExtensions({ env }) → string[]`
  - `runDoctor({ env }) → Promise<{ ok, checks: { id, ok, blocking, detail, fix }[] }>`
  - `formatDoctor(report) → string`
  - The CLI commands `qaid doctor [--json]` (exit 1 when not ready), `qaid install-agy [--yes]` (exit 3 without `--yes`), and `qaid update-agy`.

- [ ] **Step 1: Write the failing tests**

`tests/doctor.test.mjs`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox, qaid } from './helpers.mjs';
import { findApp } from '../plugins/claude-leader/lib/doctor.mjs';

const noAgy = () => sandbox({ CLAUDE_LEADER_AGY_CMD: undefined, PATH: path.dirname(process.execPath), Path: undefined });

test('doctor is ready when agy is installed, current and signed in', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const r = qaid(['doctor'], { env: s.env });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /✓ Antigravity CLI: .* \(env\)/);
  assert.match(r.stdout, /✓ agy version 1\.5\.19/);
  assert.match(r.stdout, /✓ Signed in; quota readable/);
  assert.match(r.stdout, /Ready\./);
});

test('doctor explains a missing CLI and how to install it', (t) => {
  const s = noAgy(); t.after(s.cleanup);
  const r = qaid(['doctor'], { env: s.env });
  assert.equal(r.code, 1);
  assert.match(r.stdout, /✗ Antigravity CLI not found/);
  assert.match(r.stdout, /qaid install-agy/);
});

test('doctor flags an old CLI and a signed-out account', (t) => {
  const s = sandbox({ FAKE_AGY_VERSION: '1.4.0', FAKE_AGY_MODE: 'signed-out' }); t.after(s.cleanup);
  const r = qaid(['doctor'], { env: s.env });
  assert.equal(r.code, 1);
  assert.match(r.stdout, /✗ agy version 1\.4\.0 \(needs 1\.5\.19 or newer\)/);
  assert.match(r.stdout, /✗ Quota could not be read: Error: not signed in/);
  assert.match(r.stdout, /run agy once in a terminal/);
});

test('doctor accepts API-key mode with a note', (t) => {
  const s = sandbox({ FAKE_AGY_MODE: 'api-key' }); t.after(s.cleanup);
  const r = qaid(['doctor'], { env: s.env });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /Gemini API key/);
});

test('doctor reports the App and the IDE extension when present', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  fs.mkdirSync(path.join(s.home, '.vscode', 'extensions', 'google.google-antigravity-1.13.0'), { recursive: true });
  const report = JSON.parse(qaid(['doctor', '--json'], { env: s.env }).stdout);
  assert.match(report.checks.find((c) => c.id === 'ide').detail, /google\.google-antigravity-1\.13\.0/);
  assert.equal(findApp({ env: { CLAUDE_LEADER_FAKE_HOME: '/h' }, platform: 'darwin', exists: (p) => p === '/Applications/Antigravity.app' }), '/Applications/Antigravity.app');
  assert.equal(findApp({ env: { CLAUDE_LEADER_FAKE_HOME: '/h' }, platform: 'linux', exists: () => true }), null);
});

test('install-agy asks first and never runs the installer without --yes', (t) => {
  const s = noAgy(); t.after(s.cleanup);
  const r = qaid(['install-agy'], { env: s.env });
  assert.equal(r.code, 3);
  assert.match(r.stdout, /antigravity\.google\/cli\/install\.(sh|ps1)/);
  assert.match(r.stdout, /--yes/);
});

test('install-agy does nothing when agy is already installed', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const r = qaid(['install-agy', '--yes'], { env: s.env });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /already installed/);
});

test('update-agy runs agy update', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const r = qaid(['update-agy'], { env: s.env });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /up to date/);
});
```

- [ ] **Step 2: Run the tests and see them fail**

Run: `node --test tests/doctor.test.mjs`
Expected: FAIL with `Cannot find module` for `lib/doctor.mjs`.

- [ ] **Step 3: Write the module and the commands**

`plugins/claude-leader/lib/doctor.mjs`:

```js
import fs from 'node:fs';
import path from 'node:path';
import { homeDir, stateDir, claudeConfigDir } from './platform.mjs';
import { resolveAgy, agyVersion, compareVersions, MIN_AGY_VERSION } from './locate.mjs';
import { readUsage, recordQuota } from './quota.mjs';
import { loadConfig } from './refresh.mjs';
import { readJson } from './state.mjs';
import { isClaudeLeaderStatusline } from './statusline.mjs';

export function findApp({ env = process.env, platform = process.platform, exists = fs.existsSync } = {}) {
  const home = homeDir(env);
  let paths = [];
  if (platform === 'darwin') paths = ['/Applications/Antigravity.app', path.posix.join(home, 'Applications', 'Antigravity.app')];
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA || path.win32.join(home, 'AppData', 'Local');
    paths = [path.win32.join(local, 'Programs', 'Antigravity', 'Antigravity.exe')];
  }
  return paths.find((p) => exists(p)) ?? null;
}

export function findIdeExtensions({ env = process.env } = {}) {
  const home = homeDir(env);
  const found = [];
  for (const base of ['.vscode', '.vscode-insiders']) {
    let names = [];
    try { names = fs.readdirSync(path.join(home, base, 'extensions')); } catch { /* none */ }
    for (const name of names) {
      if (name.toLowerCase().startsWith('google.google-antigravity-')) found.push(path.join(home, base, 'extensions', name));
    }
  }
  return found;
}

export async function runDoctor({ env = process.env } = {}) {
  const checks = [];
  const add = (check) => checks.push({ fix: null, ...check });

  const nodeMajor = Number(process.versions.node.split('.')[0]);
  add({ id: 'node', ok: nodeMajor >= 20, blocking: true, detail: `Node.js ${process.versions.node}`, fix: nodeMajor >= 20 ? null : 'node' });

  const dir = stateDir(env);
  let writable = true;
  try { fs.mkdirSync(dir, { recursive: true }); fs.accessSync(dir, fs.constants.W_OK); } catch { writable = false; }
  add({ id: 'state', ok: writable, blocking: true, detail: `State folder ${dir}`, fix: writable ? null : `Make ${dir} a writable folder` });

  const agy = resolveAgy({ env, config: loadConfig(env) });
  add({
    id: 'agy', ok: Boolean(agy), blocking: true,
    detail: agy ? `Antigravity CLI: ${agy.command.join(' ')} (${agy.source})` : 'Antigravity CLI not found',
    fix: agy ? null : 'install-agy',
  });

  if (agy) {
    const version = await agyVersion(agy, { env });
    const current = Boolean(version) && compareVersions(version, MIN_AGY_VERSION) >= 0;
    add({ id: 'agy-version', ok: current, blocking: true, detail: `agy version ${version ?? 'unknown'} (needs ${MIN_AGY_VERSION} or newer)`, fix: current ? null : 'update-agy' });

    const usage = await readUsage(agy, { timeoutMs: 30_000, cwd: writable ? dir : undefined, env });
    if (writable) recordQuota(dir, usage);
    if (usage.status === 'ok') add({ id: 'quota', ok: true, blocking: false, detail: 'Signed in; quota readable' });
    else if (usage.status === 'api-key') add({ id: 'quota', ok: true, blocking: false, detail: 'Connected with a Gemini API key: there is no account quota, so usage tracking shows tokens only' });
    else add({ id: 'quota', ok: false, blocking: true, detail: `Quota could not be read: ${usage.error}`, fix: 'sign-in' });
  }

  const app = findApp({ env });
  add({ id: 'app', ok: true, blocking: false, detail: app ? `Antigravity App: ${app}` : 'Antigravity App: not installed (optional)' });
  const extensions = findIdeExtensions({ env });
  add({ id: 'ide', ok: true, blocking: false, detail: extensions.length ? `IDE extension: ${extensions.map((p) => path.basename(p)).join(', ')}` : 'IDE extension: not installed (optional)' });

  const settings = readJson(path.join(claudeConfigDir(env), 'settings.json'), {}) ?? {};
  const statusline = isClaudeLeaderStatusline(settings.statusLine?.command);
  add({ id: 'statusline', ok: true, blocking: false, detail: statusline ? 'Status line: installed' : 'Status line: not installed (run /claude-leader:statusline)' });

  return { ok: checks.every((c) => c.ok || !c.blocking), checks };
}

const FIXES = {
  node: 'Install Node.js 20 or newer from https://nodejs.org',
  'install-agy': 'Install it with: qaid install-agy (it asks before running the official installer)',
  'update-agy': 'Update it with: qaid update-agy',
  'sign-in': 'Sign in: run agy once in a terminal and finish the browser sign-in',
};

export function formatDoctor(report) {
  const lines = report.checks.map((c) => {
    const mark = c.ok ? '✓' : (c.blocking ? '✗' : '!');
    return `${mark} ${c.detail}${c.fix ? `\n    → ${FIXES[c.fix] ?? c.fix}` : ''}`;
  });
  lines.push(report.ok ? 'Ready.' : 'Not ready: fix the items marked ✗.');
  return lines.join('\n');
}
```

In `plugins/claude-leader/lib/cli.mjs`, replace the line `import { refreshQuota } from './refresh.mjs';` with:

```js
import { refreshQuota, loadConfig } from './refresh.mjs';
```

Then add these imports below the existing ones:

```js
import { runDoctor, formatDoctor } from './doctor.mjs';
import { resolveAgy, installerCommand } from './locate.mjs';
import { runCommand } from './proc.mjs';
```

Then add these entries to `COMMANDS`, after `statusline`:

```js
  async doctor({ flags, env }) {
    const report = await runDoctor({ env });
    out(flags.has('--json') ? JSON.stringify(report, null, 2) : formatDoctor(report));
    return report.ok ? 0 : 1;
  },

  async 'install-agy'({ flags, env }) {
    const existing = resolveAgy({ env, config: loadConfig(env) });
    if (existing) {
      out(`The Antigravity CLI is already installed: ${existing.command.join(' ')}`);
      return 0;
    }
    const installer = installerCommand(process.platform);
    if (!flags.has('--yes')) {
      out(`This runs the official Antigravity installer:\n  ${installer.display}\nRun again with --yes to continue.`);
      return 3;
    }
    const r = await runCommand(installer.command, [], { timeoutMs: 10 * 60_000, env });
    if (r.stdout.trim()) out(r.stdout.trim());
    if (r.stderr.trim()) err(r.stderr.trim());
    if (r.code !== 0) {
      err('The installer failed. Run /claude-leader:doctor for details.');
      return 1;
    }
    const after = resolveAgy({ env, config: loadConfig(env) });
    out(after
      ? `Installed: ${after.command[0]}. Next, run agy once in a terminal to sign in.`
      : 'The installer finished, but agy is not in the usual places yet. Open a new terminal, then run /claude-leader:doctor.');
    return after ? 0 : 1;
  },

  async 'update-agy'({ env }) {
    const agy = resolveAgy({ env, config: loadConfig(env) });
    if (!agy) {
      err('The Antigravity CLI is not installed. Run: qaid install-agy');
      return 1;
    }
    const r = await runCommand(agy.command, ['update'], { timeoutMs: 5 * 60_000, env });
    if (r.stdout.trim()) out(r.stdout.trim());
    if (r.stderr.trim()) err(r.stderr.trim());
    return r.code === 0 ? 0 : 1;
  },
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `node --test tests/doctor.test.mjs`
Expected: 8 tests pass.

- [ ] **Step 5: Run verify and commit**

Run: `npm run verify`
Expected: `verify passed`.

```bash
git add plugins/claude-leader/lib/doctor.mjs plugins/claude-leader/lib/cli.mjs tests/doctor.test.mjs
git commit -F - <<'EOF'
Adds a setup check that finds Antigravity as a command-line tool, desktop app or editor extension, says what is missing, and installs or updates the command-line tool when the user agrees.

**Features:**
- One check reports whether Antigravity is installed, current and signed in, with the exact fix for each problem
- The Antigravity command-line tool can be installed with the official installer after the user agrees

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 11: Slash commands, README and the first real install

**Files:**

- Create: `plugins/claude-leader/commands/usage.md`, `plugins/claude-leader/commands/doctor.md`, `plugins/claude-leader/commands/statusline.md`, `README.md`, `tests/live.test.mjs`
- Test: `tests/commands.test.mjs`

**Interfaces:**

- Consumes: the launcher path `~/.claude/claude-leader/bin/qaid.mjs` from Task 8, and every CLI command from Tasks 7–10.
- Produces: the slash commands `/claude-leader:usage`, `/claude-leader:doctor` and `/claude-leader:statusline`.

- [ ] **Step 1: Write the failing tests**

`tests/commands.test.mjs`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pluginDir } from './helpers.mjs';

const LAUNCHER = 'node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/claude-leader/bin/qaid.mjs"';

for (const name of ['usage', 'doctor', 'statusline']) {
  test(`/claude-leader:${name} has a description and runs qaid through the launcher`, () => {
    const text = fs.readFileSync(path.join(pluginDir, 'commands', `${name}.md`), 'utf8');
    const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? '';
    assert.match(frontmatter, /^description: .+$/m);
    assert.match(frontmatter, /^allowed-tools: Bash\(node:\*\)$/m);
    assert.ok(text.includes(LAUNCHER), 'uses the stable launcher path');
  });
}
```

`tests/live.test.mjs`:

```js
// Talks to the real agy. Skipped unless CLAUDE_LEADER_LIVE=1. Costs no model tokens.
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveAgy, agyVersion, compareVersions, MIN_AGY_VERSION } from '../plugins/claude-leader/lib/locate.mjs';
import { readUsage } from '../plugins/claude-leader/lib/quota.mjs';

const live = process.env.CLAUDE_LEADER_LIVE === '1';

test('the real agy is current and its /usage output still parses', { skip: !live }, async () => {
  const agy = resolveAgy();
  assert.ok(agy, 'agy is installed');
  assert.ok(compareVersions(await agyVersion(agy), MIN_AGY_VERSION) >= 0);
  const usage = await readUsage(agy);
  assert.ok(usage.status === 'ok' || usage.status === 'api-key', usage.error);
  if (usage.status === 'ok') {
    assert.ok(usage.groups.length >= 1);
    for (const g of usage.groups) assert.ok(g.h5 && g.weekly, `${g.label} has both windows`);
  }
});
```

- [ ] **Step 2: Run the tests and see them fail**

Run: `node --test tests/commands.test.mjs`
Expected: FAIL with `ENOENT` for `commands/usage.md`.

- [ ] **Step 3: Write the commands and the README**

`plugins/claude-leader/commands/usage.md`:

```markdown
---
description: Show Antigravity quota for each model group (5-hour and weekly) with reset times
allowed-tools: Bash(node:*)
---

Run this with the Bash tool:

node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/claude-leader/bin/qaid.mjs" usage --refresh

In PowerShell, run instead: node "$env:USERPROFILE\.claude\claude-leader\bin\qaid.mjs" usage --refresh

Show the output to the user exactly as printed, inside a code block. If any group is below 20%, add one sentence naming it and when it resets. Say nothing else.
```

`plugins/claude-leader/commands/doctor.md`:

```markdown
---
description: Check the Claude Leader and Antigravity setup, and fix what is missing
allowed-tools: Bash(node:*)
---

Run this with the Bash tool:

node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/claude-leader/bin/qaid.mjs" doctor

In PowerShell, run instead: node "$env:USERPROFILE\.claude\claude-leader\bin\qaid.mjs" doctor

Show the output to the user inside a code block. Then handle each item marked ✗, one at a time:

- **Antigravity CLI not found:** ask the user whether to run the official Antigravity installer, and show the installer command from `qaid install-agy` (run it without `--yes` first; it only prints the command). Run `qaid install-agy --yes` only after the user agrees.
- **agy version too old:** ask the user, then run `qaid update-agy`.
- **Quota could not be read** (usually not signed in): tell the user to run `agy` once in their own terminal and finish the browser sign-in. You cannot do this for them.
- **Status line not installed** (marked !): offer `/claude-leader:statusline`.

After any fix, run doctor again and show the new result.
```

`plugins/claude-leader/commands/statusline.md`:

```markdown
---
description: Add Antigravity quota to the Claude Code status line (or remove it with "remove")
allowed-tools: Bash(node:*)
argument-hint: "[remove]"
---

If the arguments say remove or uninstall, run this with the Bash tool:

node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/claude-leader/bin/qaid.mjs" statusline uninstall

Otherwise run:

node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/claude-leader/bin/qaid.mjs" statusline install

In PowerShell, use "$env:USERPROFILE\.claude\claude-leader\bin\qaid.mjs" in place of the path above.

Tell the user the result in one sentence. When it installed, add that the status line updates on the next message, and that their settings were backed up in ~/.claude/claude-leader/backups.

Arguments: $ARGUMENTS
```

`README.md`:

````markdown
# Claude Leader (قائد)

Claude plans and reviews; Antigravity models implement.

Claude Leader is a Claude Code plugin. It lets Claude Opus act as the leader of your Antigravity models: Hydrogen, Neon, Carbon and the rest. Claude writes the plan and reviews the work, and Antigravity does the implementation on its own quota.

> **Status: phase 1 of 5.** This version shows your Antigravity quota everywhere and checks your setup. Dispatching work to Antigravity arrives in phase 3. See [the roadmap](docs/superpowers/plans/2026-11-28-claude-leader-roadmap.md).

## What phase 1 gives you

- **Quota at a glance**: the five-hour and weekly limits for each Antigravity model group, shown in the status line, when a session starts, and in `/claude-leader:usage`. Reading it costs no tokens.
- **A setup check**: `/claude-leader:doctor` finds Antigravity as a CLI, desktop app or editor extension, and installs or updates the CLI when you agree.

## Install

Requires Claude Code and Node.js 20 or newer.

```text
/plugin marketplace add <owner>/claude-leader
/plugin install claude-leader@claude-leader
```

Start a new session, then run `/claude-leader:doctor` and `/claude-leader:statusline`.

## Privacy

Claude Leader sends nothing anywhere. It runs your local `agy` to read quota and keeps its files in `~/.claude/claude-leader/`.

## License

MIT
````

- [ ] **Step 4: Run verify and see everything pass**

Run: `npm run verify`
Expected: every suite passes, the live test shows as skipped, and the last line reads `verify passed`.

- [ ] **Step 5: Run the live contract test against the real agy**

Run: `CLAUDE_LEADER_LIVE=1 node --test tests/live.test.mjs`
Expected: 1 test passes. If it fails, the real `/usage` output has changed shape. Record the output in `tests/fixtures/` and fix `parseUsage` before continuing.

- [ ] **Step 6: Install the plugin in Claude Code from this folder and check it by hand**

1. In Claude Code, run `/plugin marketplace add /Users/abdulazizhafiz/Documents/Claude-Master-Antigravity`, then `/plugin install claude-leader@claude-leader`, then restart Claude Code.
2. Start a session. Expected: a line beginning `Antigravity quota: Gem 5h`.
3. Run `/claude-leader:doctor`. Expected: `Ready.`
4. Run `/claude-leader:usage`. Expected: the report with bars for Gemini and Claude+GPT.
5. Run `/claude-leader:statusline`. Expected: after the next message, the status line shows `AG Gem … │ C+G …`.
6. Run `/claude-leader:statusline remove`. Expected: the status line disappears, and `~/.claude/settings.json` has no `statusLine` key.

Write down anything that differs from the expected results in the pull request description.

- [ ] **Step 7: Commit**

```bash
git add plugins/claude-leader/commands README.md tests/commands.test.mjs tests/live.test.mjs
git commit -F - <<'EOF'
Adds the usage, doctor and status line commands to Claude Code and a README for the first phase, so the plugin can be installed and used end to end.

**Features:**
- Antigravity quota can be checked from inside Claude Code with one command
- A setup command checks everything and walks the user through each fix
- The quota status line can be added or removed with one command

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

- [ ] **Step 8: Open the phase 1 pull request**

Push `ft/claude-leader`, then open the pull request `Merging ft/claude-leader into dev` with the body built as [docs/git-guide.md](../../git-guide.md) describes. Pushing needs the GitHub repository from phase 5. Until it exists, the user may choose to review the branch locally instead.
