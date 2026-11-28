# Qaid, Phase 2: skill sharing — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Antigravity reads every skill installed in Claude Code where it lives, with no copies. `qaid sync` sets this up, backs up and disables the old copies, and checks what Antigravity sees. `qaid undo` reverses everything.

**Architecture:** `lib/sources.mjs` lists Claude's skill folders. `lib/agy-config.mjs` merges them into `~/.gemini/config/skills.json` and records which entries Qaid owns. `lib/duplicates.mjs` finds old copies and moves or disables them, recording each action for undo. `lib/verify-skills.mjs` compares `agy -p /skills` with Claude's skills. `lib/sync.mjs` ties these together for the CLI, the session-start hook and `/qaid:setup`.

**Tech Stack:** Node.js 20+, no dependencies, `node:test`, the fake `agy`.

**Spec:** [docs/superpowers/specs/2026-11-28-qaid-design.md](../specs/2026-11-28-qaid-design.md), section 7. Roadmap: [2026-11-28-qaid-roadmap.md](2026-11-28-qaid-roadmap.md).

## Probe results (spec §13, items 3 and 6), 2026-11-28, `agy` 1.5.19

1. **Entries in `skills.json` load with plain names** (for example `agents-sdk`, `zz-plugskill`) when no other copy has the same name. With the imported Claude plugins still enabled, skills from plugin folders got path-shaped names, such as `config:..:..:.claude:plugins:…:brainstorming`. So the imported copies must be disabled for names to come out right.
2. In practice, the Claude folders declared in `skills.json` won over the copies in `~/.gemini/skills`. `agents-sdk` resolved to `~/.claude/skills`, even though the documentation describes the opposite priority. Moving the copies out anyway keeps the result independent of that order.
3. Registering plugin folders through `plugins.json` names each plugin after its version folder (`1.0.0:…`), so it is not used.
4. Antigravity follows a symlinked `skills` folder but not symlinked individual skills. No links are needed, because entries point at the real folders.
5. A plugin's `plugin.json` may declare extra skill folders (`ui-ux-pro-max` declares `"skills": "./.claude/skills/"`). The default `skills/` folder also counts.
6. **The App (item 3) could not be checked**, because it is not installed here. Its link fallback moves to phase 5 (hardening), and `doctor` already reports when the App is present.

## Found during the live run, after the final review

- Entries whose path contains a `plugins` folder get path-shaped names. Plugin skills folders are therefore listed through links in `~/.claude/qaid/skill-links/` (`lib/links.mjs`).
- Disabled imported plugins still claim their skill names, so their folders move into the backup too (`movePlugins` in `lib/duplicates.mjs`).
- Both changes have their own tests (`tests/links.test.mjs`, and the imported-plugin test in `tests/duplicates.test.mjs`). The live check then reported all 91 skills read from Claude's folders.

## Global Constraints

- Everything from the phase 1 plan's Global Constraints still applies: Node 20+, no dependencies, no shell for `agy`, state in `stateDir()`, the sandbox in tests, commit format and credit line.
- Claude's folders (`~/.claude/skills`, `~/.claude/plugins`) are **read only**. Nothing in this phase writes, moves or deletes there.
- `~/.agents/skills` is never changed, because other tools own it.
- Qaid's own plugin (`qaid`) is never shared with Antigravity.
- Every change in `~/.gemini` is recorded in `sync-state.json` and reversed by `qaid undo`.
- The session-start hook only keeps `skills.json` current. It never moves files, disables plugins or runs `agy`.
- `skills.json` that is not valid JSON is never overwritten.

## Review Focus

1. **A plugin update changes the install folder** (`…/superpowers/6.4.1` becomes `…/6.4.2`). The next session must replace the old entry, not keep both.
2. **The user's own entries in `skills.json`**, including any extra keys such as `inherits`, must survive sync and undo unchanged.
3. **A copy in `~/.gemini/skills` is a symlink back into `~/.claude`.** It must not be moved, and undo must never touch it.
4. **Undo after the user re-created a moved folder.** Undo must not overwrite the user's new folder; it reports it instead.
5. **The same plugin installed from two marketplaces.** It is shared once, so Antigravity does not see the same skill name twice.

---

### Task 1: Carried-over phase 1 fixes

**Files:**
- Modify: `plugins/qaid/lib/state.mjs`, `plugins/qaid/lib/refresh.mjs`, `plugins/qaid/lib/hook.mjs`, `plugins/qaid/lib/cli.mjs`, `plugins/qaid/lib/statusline.mjs`, `plugins/qaid/lib/doctor.mjs`
- Test: `tests/cli-usage.test.mjs`, `tests/statusline.test.mjs`, `tests/state.test.mjs`

**Interfaces:**
- Produces:
  - `touchLock(file)` (from `state.mjs`)
  - `RETRY_MS` and `withRefreshLock(env, fn) → Promise<result|null>` (from `refresh.mjs`). The lock stays in place for 60 seconds afterwards, as the back-off timer.
  - `isQaidStatusline(command, env)`
  - `main` now turns any thrown error into one line and exit code 1.

- [ ] **Step 1: Write the failing tests**

<!-- append: tests/cli-usage.test.mjs -->
```js
test('the background refresh skips a fresh reading and keeps its lock as a one-minute timer', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  qaid(['refresh'], { env: s.env });
  assert.equal(agyCalls(s.logFile).length, 1);
  assert.ok(fs.existsSync(path.join(s.stateDir, 'refresh.lock')), 'the lock stays as the back-off timer');
  fs.rmSync(path.join(s.stateDir, 'refresh.lock'));
  qaid(['refresh'], { env: s.env });
  assert.equal(agyCalls(s.logFile).length, 1, 'a fresh reading is not read again');
});

test('an unexpected error prints one line instead of a stack trace', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, (t) => {
  const s = sandbox(); t.after(s.cleanup);
  fs.mkdirSync(s.configDir, { recursive: true });
  const file = path.join(s.configDir, 'settings.json');
  fs.writeFileSync(file, '{}');
  fs.chmodSync(file, 0o000);
  t.after(() => { try { fs.chmodSync(file, 0o600); } catch { /* the sandbox is already gone */ } });
  const r = qaid(['statusline', 'install'], { env: s.env });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /^qaid statusline: .*EACCES.*Run \/qaid:doctor/);
  assert.doesNotMatch(r.stderr, /\n\s+at /);
});
```

<!-- edit: tests/statusline.test.mjs -->
```text
<<<< FIND
  fs.rmSync(s.logFile, { force: true });
};
==== REPLACE
  fs.rmSync(s.logFile, { force: true });
  fs.rmSync(path.join(s.stateDir, 'refresh.lock'), { force: true });
};
>>>>
```

<!-- append: tests/statusline.test.mjs -->
```js
test('a custom QAID_HOME still recognises the installed status line', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const env = { ...s.env, QAID_HOME: path.join(s.home, 'custom-state') };
  assert.equal(qaid(['statusline', 'install'], { env }).code, 0);
  assert.equal(qaid(['statusline', 'uninstall'], { env }).code, 0);
});
```

<!-- append: tests/state.test.mjs -->
```js
test('breaking a stale lock leaves only the new lock behind', () => {
  const dir = tmp();
  const file = path.join(dir, 'x.lock');
  fs.writeFileSync(file, '1');
  const old = new Date(Date.now() - 120_000);
  fs.utimesSync(file, old, old);
  assert.equal(tryLock(file, 60_000), true);
  assert.deepEqual(fs.readdirSync(dir), ['x.lock']);
});
```

- [ ] **Step 2: Run the tests and see them fail**

Run: `node --test tests/cli-usage.test.mjs tests/statusline.test.mjs tests/state.test.mjs`
Expected: three failures:
- the kept-lock test (the lock is removed today)
- the one-line error test (a stack trace today)
- the custom `QAID_HOME` test (uninstall exits 1)

The stale-lock test may already pass. It guards the rename change against regressions.

- [ ] **Step 3: Write the fixes**

<!-- edit: plugins/qaid/lib/state.mjs -->
```text
<<<< FIND
      if (age <= staleMs) return false;
      fs.rmSync(file, { force: true });
==== REPLACE
      if (age <= staleMs) return false;
      // Rename before removing, so two processes never both break the same stale lock.
      const stale = `${file}.stale.${process.pid}.${Math.random().toString(36).slice(2)}`;
      try { fs.renameSync(file, stale); } catch { continue; }
      fs.rmSync(stale, { force: true });
>>>>
```

<!-- append: plugins/qaid/lib/state.mjs -->
```js
/** Mark a lock as just used, so its age measures time since the last attempt. */
export function touchLock(file) {
  const now = new Date();
  try { fs.utimesSync(file, now, now); } catch { fs.writeFileSync(file, String(process.pid)); }
}
```

<!-- edit: plugins/qaid/lib/refresh.mjs -->
```text
<<<< FIND
import { readJson } from './state.mjs';
==== REPLACE
import { readJson, tryLock, touchLock } from './state.mjs';
>>>>
<<<< FIND
export function loadConfig(env = process.env) {
==== REPLACE
export const RETRY_MS = 60_000;

/**
 * Run fn while holding the refresh lock. The lock is kept afterwards: its age is the
 * one-minute back-off timer, whether or not the attempt managed to save anything.
 */
export async function withRefreshLock(env, fn) {
  const dir = stateDir(env);
  fs.mkdirSync(dir, { recursive: true });
  const lock = path.join(dir, 'refresh.lock');
  if (!tryLock(lock, RETRY_MS)) return null;
  try { return await fn(); } finally { touchLock(lock); }
}

export function loadConfig(env = process.env) {
>>>>
```

<!-- file: plugins/qaid/lib/hook.mjs -->
```js
import { stateDir, pluginRoot } from './platform.mjs';
import { loadQuota, ageMs } from './quota.mjs';
import { refreshQuota, withRefreshLock, RETRY_MS } from './refresh.mjs';
import { installLauncher } from './launcher.mjs';
import { sessionNotice } from './format.mjs';

const REUSE_MS = 2 * 60_000;

/** SessionStart output. Never throws: a failure becomes a message, never a blocked session. */
export async function sessionStart({ env = process.env, now = Date.now } = {}) {
  try {
    const dir = stateDir(env);
    installLauncher(dir, pluginRoot());
    let cache = loadQuota(dir);
    const lastAttempt = Date.parse(cache?.lastAttemptAt ?? '');
    const triedRecently = Number.isFinite(lastAttempt) && now() - lastAttempt < RETRY_MS;
    // Skip agy after a recent attempt, so an offline agy does not delay every session start.
    if (ageMs(cache, now()) > REUSE_MS && !triedRecently) {
      cache = (await withRefreshLock(env, () => refreshQuota({ env, timeoutMs: 10_000 }))) ?? cache;
    }
    const { line } = sessionNotice(cache, now());
    return {
      systemMessage: line,
      hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: `Qaid: ${line}` },
    };
  } catch (e) {
    return { systemMessage: `Qaid: the startup check failed (${e.message}). Run /qaid:doctor.` };
  }
}
```

<!-- edit: plugins/qaid/lib/cli.mjs -->
```text
<<<< FIND
import { refreshQuota, loadConfig } from './refresh.mjs';
==== REPLACE
import { refreshQuota, loadConfig, withRefreshLock } from './refresh.mjs';
>>>>
<<<< FIND
import { renderStatusline, installStatusline, uninstallStatusline } from './statusline.mjs';
==== REPLACE
import { renderStatusline, installStatusline, uninstallStatusline, shouldRefresh } from './statusline.mjs';
>>>>
<<<< FIND
  async refresh({ env }) {
    const lock = path.join(stateDir(env), 'refresh.lock');
    if (!tryLock(lock, 60_000)) return 0;
    try { await refreshQuota({ env }); } finally { unlock(lock); }
    return 0;
  },
==== REPLACE
  async refresh({ env }) {
    await withRefreshLock(env, async () => {
      // Another refresh may have finished while this one waited to start.
      if (!shouldRefresh(loadQuota(stateDir(env)))) return;
      await refreshQuota({ env });
    });
    return 0;
  },
>>>>
<<<< FIND
  return handler({ args, flags, env });
}
==== REPLACE
  try {
    return await handler({ args, flags, env });
  } catch (e) {
    err(`qaid ${name}: ${e.message}. Run /qaid:doctor for help.`);
    return 1;
  }
}
>>>>
```

<!-- edit: plugins/qaid/lib/statusline.mjs -->
```text
<<<< FIND
export function isQaidStatusline(command) {
  return typeof command === 'string' && OURS.test(command);
}
==== REPLACE
export function isQaidStatusline(command, env = process.env) {
  if (typeof command !== 'string') return false;
  return OURS.test(command) || command === launcherCommand(stateDir(env), 'statusline');
}
>>>>
<<<< FIND
  if (!original?.command || isQaidStatusline(original.command)) return ours;
==== REPLACE
  if (!original?.command || isQaidStatusline(original.command, env)) return ours;
>>>>
<<<< FIND
  const previous = isQaidStatusline(current?.command) ?
==== REPLACE
  const previous = isQaidStatusline(current?.command, env) ?
>>>>
<<<< FIND
  if (!isQaidStatusline(settings.statusLine?.command)) {
==== REPLACE
  if (!isQaidStatusline(settings.statusLine?.command, env)) {
>>>>
```

<!-- edit: plugins/qaid/lib/doctor.mjs -->
```text
<<<< FIND
  const statusline = isQaidStatusline(settings.statusLine?.command);
==== REPLACE
  const statusline = isQaidStatusline(settings.statusLine?.command, env);
>>>>
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `npm run verify`
Expected: `verify passed`.

- [ ] **Step 5: Commit**

```bash
git add -A plugins tests
git commit -F - <<'EOF'
Fixes the issues carried over from the first phase's review: quota is never read twice at once, a failed reading always waits a minute before the next try, a custom settings folder is recognised, and unexpected errors print one clear line.

**Fixes:**
- Two status line refreshes can no longer read Antigravity quota at the same time
- After a failed quota reading the next try always waits a minute
- The status line is recognised when Qaid keeps its files in a custom folder
- Unexpected errors print one line with a pointer to the setup check instead of a stack trace

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 2: Claude's skill sources

**Files:**
- Create: `plugins/qaid/lib/sources.mjs`, `tests/claude-home.mjs`
- Test: `tests/sources.test.mjs`

**Interfaces:**
- Consumes: `claudeConfigDir`, `readJson`, `compareVersions`.
- Produces:
  - `SELF = 'qaid'`
  - `skillNames(dir) → string[]`
  - `collectSources({ env }) → { userSkillsDir: string|null, userSkills: string[], plugins: { id, name, version, installPath, skillDirs: string[], skills: string[] }[], skipped: { id, reason }[] }`
  - `claudeSkillIndex(sources) → Map<name, realpath of the skill folder>`, in which a user skill wins a name clash
- Produces (test helpers):
  - `addSkill(dir, name, body?)`
  - `addPlugin(configDir, id, { version, scope, skillsField, skills, skillsDir, enabled }) → installPath`

- [ ] **Step 1: Write the test helpers and the failing tests**

<!-- file: tests/claude-home.mjs -->
```js
// Builds a fake ~/.claude for tests: user skills, installed plugins, enabled flags.
import fs from 'node:fs';
import path from 'node:path';

export function addSkill(dir, name, body = 'x') {
  fs.mkdirSync(path.join(dir, name), { recursive: true });
  fs.writeFileSync(path.join(dir, name, 'SKILL.md'), `---\nname: ${name}\ndescription: test skill ${name}\n---\n${body}\n`);
}

export function addPlugin(configDir, id, { version = '1.0.0', scope = 'user', skillsField, skills = [], skillsDir = 'skills', enabled } = {}) {
  const [name, market] = id.split('@');
  const installPath = path.join(configDir, 'plugins', 'cache', market, name, version);
  fs.mkdirSync(path.join(installPath, '.claude-plugin'), { recursive: true });
  const manifest = { name, version };
  if (skillsField !== undefined) manifest.skills = skillsField;
  fs.writeFileSync(path.join(installPath, '.claude-plugin', 'plugin.json'), JSON.stringify(manifest));
  for (const skill of skills) addSkill(path.join(installPath, skillsDir), skill);
  const file = path.join(configDir, 'plugins', 'installed_plugins.json');
  const data = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { version: 2, plugins: {} };
  data.plugins[id] = [{ scope, installPath, version, ...(scope === 'project' ? { projectPath: '/some/project' } : {}) }];
  fs.writeFileSync(file, JSON.stringify(data));
  if (enabled !== undefined) {
    const settingsFile = path.join(configDir, 'settings.json');
    const settings = fs.existsSync(settingsFile) ? JSON.parse(fs.readFileSync(settingsFile, 'utf8')) : {};
    settings.enabledPlugins = { ...settings.enabledPlugins, [id]: enabled };
    fs.writeFileSync(settingsFile, JSON.stringify(settings));
  }
  return installPath;
}
```

<!-- file: tests/sources.test.mjs -->
```js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox } from './helpers.mjs';
import { addSkill, addPlugin } from './claude-home.mjs';
import { collectSources, claudeSkillIndex } from '../plugins/qaid/lib/sources.mjs';

test('user skills are listed, and dot folders and folders without SKILL.md are skipped', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const dir = path.join(s.configDir, 'skills');
  addSkill(dir, 'alpha');
  addSkill(dir, 'beta');
  addSkill(path.join(dir, '.trash'), 'old');
  fs.mkdirSync(path.join(dir, 'empty'), { recursive: true });
  const src = collectSources({ env: s.env });
  assert.equal(src.userSkillsDir, dir);
  assert.deepEqual(src.userSkills, ['alpha', 'beta']);
});

test('enabled user-scope plugins are included with their skills folders', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const p = addPlugin(s.configDir, 'tools@market', { skills: ['one', 'two'] });
  const [plugin] = collectSources({ env: s.env }).plugins;
  assert.equal(plugin.name, 'tools');
  assert.deepEqual(plugin.skillDirs, [path.join(p, 'skills')]);
  assert.deepEqual(plugin.skills, ['one', 'two']);
});

test('a skills folder declared in plugin.json is used', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const p = addPlugin(s.configDir, 'ui@market', { skillsField: './.claude/skills/', skillsDir: '.claude/skills', skills: ['design'] });
  assert.deepEqual(collectSources({ env: s.env }).plugins[0].skillDirs, [path.join(p, '.claude', 'skills')]);
});

test('a declared folder outside the plugin is ignored', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  addPlugin(s.configDir, 'bad@market', { skillsField: '../../../' });
  assert.deepEqual(collectSources({ env: s.env }).plugins, []);
});

test('disabled and project-scope plugins, and Qaid itself, are left out', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  addPlugin(s.configDir, 'off@market', { skills: ['x'], enabled: false });
  addPlugin(s.configDir, 'proj@market', { skills: ['y'], scope: 'project' });
  addPlugin(s.configDir, 'qaid@qaid', { skills: ['antigravity-driven-development'] });
  const src = collectSources({ env: s.env });
  assert.deepEqual(src.plugins, []);
  assert.deepEqual(src.skipped.map((x) => [x.id, x.reason]), [['off@market', 'disabled in Claude Code'], ['proj@market', 'project scope']]);
});

test('a plugin installed from two marketplaces is shared once, the newest version winning', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  addPlugin(s.configDir, 'sp@dev', { version: '6.4.0', skills: ['brainstorming'] });
  addPlugin(s.configDir, 'sp@main', { version: '6.4.1', skills: ['brainstorming'] });
  const src = collectSources({ env: s.env });
  assert.equal(src.plugins.length, 1);
  assert.equal(src.plugins[0].id, 'sp@main');
  assert.deepEqual(src.skipped, [{ id: 'sp@dev', reason: 'duplicate of sp@main' }]);
});

test('the skill index maps each name to its real folder, user skills first', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  addSkill(path.join(s.configDir, 'skills'), 'shared');
  const p = addPlugin(s.configDir, 'tools@market', { skills: ['shared', 'own'] });
  const index = claudeSkillIndex(collectSources({ env: s.env }));
  assert.equal(index.get('shared'), fs.realpathSync(path.join(s.configDir, 'skills', 'shared')));
  assert.equal(index.get('own'), fs.realpathSync(path.join(p, 'skills', 'own')));
});

test('a machine without Claude files gives empty sources', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  assert.deepEqual(collectSources({ env: s.env }), { userSkillsDir: null, userSkills: [], plugins: [], skipped: [] });
});
```

- [ ] **Step 2: Run the tests and see them fail**

Run: `node --test tests/sources.test.mjs`
Expected: FAIL with `Cannot find module` for `lib/sources.mjs`.

- [ ] **Step 3: Write the module**

<!-- file: plugins/qaid/lib/sources.mjs -->
```js
import fs from 'node:fs';
import path from 'node:path';
import { claudeConfigDir } from './platform.mjs';
import { readJson } from './state.mjs';
import { compareVersions } from './locate.mjs';

/** Qaid's own skills tell Claude to dispatch work to Antigravity, so Antigravity never gets them. */
export const SELF = 'qaid';

const isDir = (p) => {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
};

/** Skill folders inside dir: each has a SKILL.md. Dot folders such as .trash are skipped. */
export function skillNames(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  return entries
    .filter((e) => !e.name.startsWith('.') && fs.existsSync(path.join(dir, e.name, 'SKILL.md')))
    .map((e) => e.name)
    .sort();
}

/** The default skills/ folder plus any folders plugin.json declares, if they stay inside the plugin. */
function skillDirsOf(installPath) {
  const manifest = readJson(path.join(installPath, '.claude-plugin', 'plugin.json'), {}) ?? {};
  const declared = ['skills', ...[].concat(manifest.skills ?? []).filter((x) => typeof x === 'string')];
  const dirs = [];
  for (const rel of declared) {
    const dir = path.resolve(installPath, rel);
    const inside = path.relative(installPath, dir);
    if (inside.startsWith('..') || path.isAbsolute(inside)) continue;
    if (isDir(dir) && !dirs.includes(dir)) dirs.push(dir);
  }
  return dirs;
}

export function collectSources({ env = process.env } = {}) {
  const config = claudeConfigDir(env);
  const userDir = path.join(config, 'skills');
  const installed = readJson(path.join(config, 'plugins', 'installed_plugins.json'), {})?.plugins ?? {};
  const enabled = readJson(path.join(config, 'settings.json'), {})?.enabledPlugins ?? {};
  const byName = new Map();
  const skipped = [];
  for (const id of Object.keys(installed).sort()) {
    const list = Array.isArray(installed[id]) ? installed[id] : [];
    const name = id.split('@')[0];
    const entry = list.find((e) => e?.scope === 'user' && typeof e.installPath === 'string');
    if (!entry) {
      if (list.length && name !== SELF) skipped.push({ id, reason: `${list[0]?.scope ?? 'unknown'} scope` });
      continue;
    }
    if (name === SELF) continue;
    if (enabled[id] === false) {
      skipped.push({ id, reason: 'disabled in Claude Code' });
      continue;
    }
    const skillDirs = skillDirsOf(entry.installPath);
    if (!skillDirs.length) continue;
    const candidate = { id, name, version: String(entry.version ?? '0'), installPath: entry.installPath, skillDirs, skills: skillDirs.flatMap(skillNames) };
    const prev = byName.get(name);
    if (!prev) byName.set(name, candidate);
    else if (compareVersions(candidate.version, prev.version) > 0) {
      skipped.push({ id: prev.id, reason: `duplicate of ${id}` });
      byName.set(name, candidate);
    } else skipped.push({ id, reason: `duplicate of ${prev.id}` });
  }
  return { userSkillsDir: isDir(userDir) ? userDir : null, userSkills: skillNames(userDir), plugins: [...byName.values()], skipped };
}

/** Every Claude skill by name, mapped to its real folder. A user skill wins a name clash. */
export function claudeSkillIndex(sources) {
  const index = new Map();
  const add = (dir, name) => {
    if (index.has(name)) return;
    try { index.set(name, fs.realpathSync(path.join(dir, name))); } catch { /* vanished */ }
  };
  if (sources.userSkillsDir) for (const name of sources.userSkills) add(sources.userSkillsDir, name);
  for (const plugin of sources.plugins) for (const dir of plugin.skillDirs) for (const name of skillNames(dir)) add(dir, name);
  return index;
}
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `node --test tests/sources.test.mjs`
Expected: 8 tests pass.

- [ ] **Step 5: Commit**

```bash
git add plugins/qaid/lib/sources.mjs tests/claude-home.mjs tests/sources.test.mjs
git commit -F - <<'EOF'
Finds every skill installed in Claude Code: your own skills and the skills of each enabled plugin, including plugins that keep their skills in a custom folder.

**Features:**
- Qaid knows which Claude skills to share with Antigravity, and skips disabled plugins, project plugins and itself
- A plugin installed from two marketplaces is shared once, using its newest version

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 3: Antigravity's skills.json

**Files:**
- Create: `plugins/qaid/lib/agy-config.mjs`
- Test: `tests/agy-config.test.mjs`

**Interfaces:**
- Consumes: `homeDir`, `stateDir`, `readText`, `readJson`, `writeJsonAtomic`.
- Produces:
  - `geminiDir(env)`, `agentsSkillsDir(env)`, `skillsJsonPath(env)`, `syncStatePath(env)`
  - `desiredEntries(sources) → string[]`
  - `loadSyncState(env) → { schemaVersion: 1, ownedEntries: string[], runs: { at, actions }[] }`
  - `saveSyncState(env, state)`
  - `mergeEntries(current, owned, desired) → { config, owned }`
  - `writeSkillsConfig({ env, desired }) → { file, changed, owned }`
  - `removeOwnedEntries({ env }) → { file, changed }`

- [ ] **Step 1: Write the failing tests**

<!-- file: tests/agy-config.test.mjs -->
```js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox } from './helpers.mjs';
import { writeSkillsConfig, removeOwnedEntries, skillsJsonPath, loadSyncState } from '../plugins/qaid/lib/agy-config.mjs';

const read = (s) => JSON.parse(fs.readFileSync(skillsJsonPath(s.env), 'utf8'));
const write = (s, value) => {
  fs.mkdirSync(path.dirname(skillsJsonPath(s.env)), { recursive: true });
  fs.writeFileSync(skillsJsonPath(s.env), typeof value === 'string' ? value : JSON.stringify(value));
};

test('a new skills.json lists every Claude skills folder, and Qaid records them as its own', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const r = writeSkillsConfig({ env: s.env, desired: ['/c/skills', '/c/plugins/a/skills'] });
  assert.equal(r.changed, true);
  assert.deepEqual(read(s), { entries: [{ path: '/c/skills' }, { path: '/c/plugins/a/skills' }] });
  assert.deepEqual(loadSyncState(s.env).ownedEntries, ['/c/skills', '/c/plugins/a/skills']);
});

test('running again with the same folders changes nothing', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  writeSkillsConfig({ env: s.env, desired: ['/c/skills'] });
  assert.equal(writeSkillsConfig({ env: s.env, desired: ['/c/skills'] }).changed, false);
});

test("the user's own entries and settings are kept, and an entry they already had is not taken over", (t) => {
  const s = sandbox(); t.after(s.cleanup);
  write(s, { inherits: [{ path: '/team/skills.json' }], entries: [{ path: '/mine' }, { path: '/c/skills', exclude: ['x'] }] });
  const r = writeSkillsConfig({ env: s.env, desired: ['/c/skills', '/c/plugins/a/skills'] });
  assert.deepEqual(read(s), {
    inherits: [{ path: '/team/skills.json' }],
    entries: [{ path: '/mine' }, { path: '/c/skills', exclude: ['x'] }, { path: '/c/plugins/a/skills' }],
  });
  assert.deepEqual(r.owned, ['/c/plugins/a/skills']);
});

test('an updated plugin folder replaces the old one', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  writeSkillsConfig({ env: s.env, desired: ['/c/skills', '/c/sp/6.4.1/skills'] });
  writeSkillsConfig({ env: s.env, desired: ['/c/skills', '/c/sp/6.4.2/skills'] });
  assert.deepEqual(read(s).entries, [{ path: '/c/skills' }, { path: '/c/sp/6.4.2/skills' }]);
});

test('skills.json that is not valid JSON is left unchanged', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  write(s, '{ "entries": [ // broken');
  assert.throws(() => writeSkillsConfig({ env: s.env, desired: ['/c/skills'] }), /not valid JSON/);
  assert.equal(fs.readFileSync(skillsJsonPath(s.env), 'utf8'), '{ "entries": [ // broken');
});

test("removing Qaid's entries keeps the user's and deletes a file Qaid created", (t) => {
  const s = sandbox(); t.after(s.cleanup);
  writeSkillsConfig({ env: s.env, desired: ['/c/skills'] });
  removeOwnedEntries({ env: s.env });
  assert.equal(fs.existsSync(skillsJsonPath(s.env)), false);
  write(s, { entries: [{ path: '/mine' }] });
  writeSkillsConfig({ env: s.env, desired: ['/c/skills'] });
  removeOwnedEntries({ env: s.env });
  assert.deepEqual(read(s), { entries: [{ path: '/mine' }] });
  assert.deepEqual(loadSyncState(s.env).ownedEntries, []);
});
```

- [ ] **Step 2: Run the tests and see them fail**

Run: `node --test tests/agy-config.test.mjs`
Expected: FAIL with `Cannot find module` for `lib/agy-config.mjs`.

- [ ] **Step 3: Write the module**

<!-- file: plugins/qaid/lib/agy-config.mjs -->
```js
import fs from 'node:fs';
import path from 'node:path';
import { homeDir, stateDir } from './platform.mjs';
import { readJson, readText, writeJsonAtomic } from './state.mjs';

export const geminiDir = (env = process.env) => path.join(homeDir(env), '.gemini');
export const agentsSkillsDir = (env = process.env) => path.join(homeDir(env), '.agents', 'skills');
export const skillsJsonPath = (env = process.env) => path.join(geminiDir(env), 'config', 'skills.json');
export const syncStatePath = (env = process.env) => path.join(stateDir(env), 'sync-state.json');

function samePath(a, b) {
  const norm = (p) => {
    const r = path.resolve(p);
    return process.platform === 'win32' ? r.toLowerCase() : r;
  };
  return norm(a) === norm(b);
}

/** The folders Antigravity should read: the user's skills folder and each plugin's skills folders. */
export function desiredEntries(sources) {
  return [sources.userSkillsDir, ...sources.plugins.flatMap((p) => p.skillDirs)].filter(Boolean);
}

export function loadSyncState(env = process.env) {
  const s = readJson(syncStatePath(env), null);
  return s && s.schemaVersion === 1 && Array.isArray(s.ownedEntries) && Array.isArray(s.runs)
    ? s
    : { schemaVersion: 1, ownedEntries: [], runs: [] };
}

export function saveSyncState(env, state) {
  writeJsonAtomic(syncStatePath(env), state);
}

function readSkillsJson(file) {
  const raw = readText(file);
  if (raw == null || !raw.trim()) return {};
  let parsed = null;
  // \s also matches a byte order mark.
  try { parsed = JSON.parse(raw.replace(/^\s+/, '')); } catch { /* reported below */ }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${file} is not valid JSON, so it was left unchanged`);
  }
  return parsed;
}

/** skills.json with Qaid's entries replaced by `desired`. Entries Qaid does not own stay exactly as they are. */
export function mergeEntries(current, owned, desired) {
  const entries = Array.isArray(current.entries) ? current.entries : [];
  const isOwned = (e) => e && typeof e.path === 'string' && owned.some((o) => samePath(o, e.path));
  const foreign = entries.filter((e) => !isOwned(e));
  const taken = (p) => foreign.some((e) => e && typeof e.path === 'string' && samePath(e.path, p));
  const ours = desired.filter((p) => !taken(p));
  return { config: { ...current, entries: [...foreign, ...ours.map((p) => ({ path: p }))] }, owned: ours };
}

export function writeSkillsConfig({ env = process.env, desired }) {
  const file = skillsJsonPath(env);
  const current = readSkillsJson(file);
  const state = loadSyncState(env);
  const { config, owned } = mergeEntries(current, state.ownedEntries, desired);
  const changed = JSON.stringify(config) !== JSON.stringify(current);
  if (changed) writeJsonAtomic(file, config);
  if (JSON.stringify(owned) !== JSON.stringify(state.ownedEntries)) saveSyncState(env, { ...state, ownedEntries: owned });
  return { file, changed, owned };
}

export function removeOwnedEntries({ env = process.env } = {}) {
  const file = skillsJsonPath(env);
  const state = loadSyncState(env);
  if (!state.ownedEntries.length) return { file, changed: false };
  const { config } = mergeEntries(readSkillsJson(file), state.ownedEntries, []);
  if (!config.entries.length && Object.keys(config).length === 1) fs.rmSync(file, { force: true });
  else writeJsonAtomic(file, config);
  saveSyncState(env, { ...state, ownedEntries: [] });
  return { file, changed: true };
}
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `node --test tests/agy-config.test.mjs`
Expected: 6 tests pass.

- [ ] **Step 5: Commit**

```bash
git add plugins/qaid/lib/agy-config.mjs tests/agy-config.test.mjs
git commit -F - <<'EOF'
Points Antigravity at Claude's skill folders through its global skills file, keeping any entries the user added and replacing a plugin's old folder when it updates.

**Features:**
- Antigravity reads Claude's skills where they are installed, with no copies
- Your own entries in Antigravity's skills file are left exactly as they are

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 4: Old copies: find, back up, disable, undo

**Files:**
- Create: `plugins/qaid/lib/duplicates.mjs`
- Modify: `tests/fixtures/fake-agy.mjs` (plugin list, disable, enable and `/skills`)
- Test: `tests/duplicates.test.mjs`

**Interfaces:**
- Consumes: `geminiDir`, `agentsSkillsDir`, `readJson`, `runCommand`, and `claudeSkillIndex` output.
- Produces:
  - `sameSkill(a, b) → boolean`. It is true when both paths resolve to the same folder or hold the same files.
  - `listAgyPlugins(agy, { env, cwd }) → Promise<{ name, enabled }[]>`
  - `findDuplicates({ env, sources, index, agyPlugins }) → { disable: string[], move: { name, from }[], differ: { name, path }[] }`
  - `hasWork(dup) → boolean`
  - `applyDuplicates({ dup, agy, env, cwd, backupRoot }) → Promise<{ actions, failures }>`. Actions are `{ type: 'move', from, to }` or `{ type: 'disable-plugin', name }`.
  - `undoActions({ actions, agy, env, cwd }) → Promise<{ done: string[], failures: string[] }>`
- Fake agy: `plugin list --json` prints `FAKE_AGY_PLUGINS`, or `[]`. `plugin disable|enable <name>` exits 0. `-p /skills` lists skills in Antigravity's order: `~/.gemini/skills`, then `~/.agents/skills`, then the `skills.json` entries, with the first name winning.

- [ ] **Step 1: Extend the fake agy and write the failing tests**

<!-- edit: tests/fixtures/fake-agy.mjs -->
```text
<<<< FIND
} else {
  console.error(`fake agy: unsupported arguments: ${args.join(' ')}`);
==== REPLACE
} else if (args[0] === 'plugin' && args[1] === 'list') {
  console.log(process.env.FAKE_AGY_PLUGINS || '[]');
  process.exit(0);
} else if (args[0] === 'plugin' && (args[1] === 'disable' || args[1] === 'enable')) {
  console.log(`Plugin ${args[2]} ${args[1]}d.`);
  process.exit(Number(process.env.FAKE_AGY_PLUGIN_EXIT || 0));
} else if (args[0] === '-p' && args[1] === '/skills') {
  // Antigravity's order: ~/.gemini/skills, ~/.agents/skills, then skills.json entries; the first name wins.
  const home = process.env.QAID_FAKE_HOME;
  const dirs = [path.join(home, '.gemini', 'skills'), path.join(home, '.agents', 'skills')];
  try {
    const config = JSON.parse(fs.readFileSync(path.join(home, '.gemini', 'config', 'skills.json'), 'utf8'));
    for (const e of config.entries ?? []) dirs.push(e.path);
  } catch { /* no skills.json */ }
  const seen = new Map();
  for (const dir of dirs) {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const name of names.sort()) {
      const file = path.join(dir, name, 'SKILL.md');
      if (!name.startsWith('.') && fs.existsSync(file) && !seen.has(name)) seen.set(name, { name, path: file });
    }
  }
  console.log(JSON.stringify({ status: 'SUCCESS', command: { name: 'skills', data: { skills: [...seen.values()] } } }));
  process.exit(0);
} else {
  console.error(`fake agy: unsupported arguments: ${args.join(' ')}`);
>>>>
```

<!-- file: tests/duplicates.test.mjs -->
```js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox, agyCalls, fakeAgy } from './helpers.mjs';
import { addSkill, addPlugin } from './claude-home.mjs';
import { collectSources, claudeSkillIndex } from '../plugins/qaid/lib/sources.mjs';
import { findDuplicates, applyDuplicates, undoActions, sameSkill, listAgyPlugins } from '../plugins/qaid/lib/duplicates.mjs';

const agy = { command: [process.execPath, fakeAgy] };

/** Claude has user skills alpha and beta, and plugin tools; Antigravity has old copies of them. */
function setup(s) {
  const claudeSkills = path.join(s.configDir, 'skills');
  addSkill(claudeSkills, 'alpha', 'same');
  addSkill(claudeSkills, 'beta', 'claude version');
  addPlugin(s.configDir, 'tools@market', { skills: ['tool-skill'] });
  const copies = path.join(s.home, '.gemini', 'skills');
  addSkill(copies, 'alpha', 'old copy');
  addSkill(copies, 'gemini-only');
  fs.mkdirSync(copies, { recursive: true });
  fs.symlinkSync(path.join(claudeSkills, 'beta'), path.join(copies, 'beta'), 'junction');
  const agents = path.join(s.home, '.agents', 'skills');
  addSkill(agents, 'alpha', 'same');
  addSkill(agents, 'beta', 'another tool version');
  fs.mkdirSync(path.join(s.home, '.gemini', 'config'), { recursive: true });
  fs.writeFileSync(path.join(s.home, '.gemini', 'config', 'import_manifest.json'), JSON.stringify({
    imports: [{ name: 'tools', source: 'claude-code' }, { name: 'other', source: 'gemini' }],
  }));
  const sources = collectSources({ env: s.env });
  return { sources, index: claudeSkillIndex(sources) };
}

const plugins = [{ name: 'tools', enabled: true }, { name: 'other', enabled: true }, { name: 'old', enabled: false }];

test('old copies are found: real folders to move, imported plugins to disable, other tools reported', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const { sources, index } = setup(s);
  const dup = findDuplicates({ env: s.env, sources, index, agyPlugins: plugins });
  assert.deepEqual(dup.move, [{ name: 'alpha', from: path.join(s.home, '.gemini', 'skills', 'alpha') }]);
  assert.deepEqual(dup.disable, ['tools']);
  assert.deepEqual(dup.differ, [{ name: 'beta', path: path.join(s.home, '.agents', 'skills', 'beta') }]);
});

test('sameSkill is true for the same folder or identical files', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const { index } = setup(s);
  assert.equal(sameSkill(path.join(s.home, '.agents', 'skills', 'alpha'), index.get('alpha')), true);
  assert.equal(sameSkill(path.join(s.home, '.gemini', 'skills', 'beta'), index.get('beta')), true);
  assert.equal(sameSkill(path.join(s.home, '.agents', 'skills', 'beta'), index.get('beta')), false);
});

test('applying moves copies into the backup and disables imported plugins; undo puts both back', async (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const { sources, index } = setup(s);
  const dup = findDuplicates({ env: s.env, sources, index, agyPlugins: plugins });
  const backupRoot = path.join(s.stateDir, 'backups', 'run1');
  const { actions, failures } = await applyDuplicates({ dup, agy, env: s.env, backupRoot });
  assert.deepEqual(failures, []);
  assert.equal(fs.existsSync(path.join(s.home, '.gemini', 'skills', 'alpha')), false);
  assert.ok(fs.existsSync(path.join(backupRoot, 'gemini-skills', 'alpha', 'SKILL.md')));
  assert.ok(fs.lstatSync(path.join(s.home, '.gemini', 'skills', 'beta')).isSymbolicLink(), 'the link into Claude stays');
  assert.deepEqual(agyCalls(s.logFile).at(-1), ['plugin', 'disable', 'tools']);
  const undo = await undoActions({ actions, agy, env: s.env });
  assert.deepEqual(undo.failures, []);
  assert.match(fs.readFileSync(path.join(s.home, '.gemini', 'skills', 'alpha', 'SKILL.md'), 'utf8'), /old copy/);
  assert.deepEqual(agyCalls(s.logFile).at(-1), ['plugin', 'enable', 'tools']);
});

test('undo leaves a folder the user re-created and reports it', async (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const { sources, index } = setup(s);
  const dup = findDuplicates({ env: s.env, sources, index, agyPlugins: [] });
  const { actions } = await applyDuplicates({ dup, agy, env: s.env, backupRoot: path.join(s.stateDir, 'backups', 'r') });
  addSkill(path.join(s.home, '.gemini', 'skills'), 'alpha', 'made again by the user');
  const undo = await undoActions({ actions, agy, env: s.env });
  assert.match(undo.failures[0], /exists again/);
  assert.match(fs.readFileSync(path.join(s.home, '.gemini', 'skills', 'alpha', 'SKILL.md'), 'utf8'), /made again/);
});

test('a failed disable is reported and not recorded', async (t) => {
  const s = sandbox({ FAKE_AGY_PLUGIN_EXIT: '1' }); t.after(s.cleanup);
  const { actions, failures } = await applyDuplicates({ dup: { move: [], disable: ['tools'], differ: [] }, agy, env: s.env, backupRoot: path.join(s.stateDir, 'b') });
  assert.deepEqual(actions, []);
  assert.match(failures[0], /could not disable the Antigravity copy of tools/);
});

test('listAgyPlugins reads agy plugin list --json', async (t) => {
  const s = sandbox({ FAKE_AGY_PLUGINS: JSON.stringify(plugins) }); t.after(s.cleanup);
  assert.deepEqual(await listAgyPlugins(agy, { env: s.env }), plugins);
  assert.deepEqual(await listAgyPlugins(null), []);
});
```

- [ ] **Step 2: Run the tests and see them fail**

Run: `node --test tests/duplicates.test.mjs`
Expected: FAIL with `Cannot find module` for `lib/duplicates.mjs`.

- [ ] **Step 3: Write the module**

<!-- file: plugins/qaid/lib/duplicates.mjs -->
```js
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { geminiDir, agentsSkillsDir } from './agy-config.mjs';
import { readJson } from './state.mjs';
import { runCommand } from './proc.mjs';

const SEPARATOR = Buffer.from([0]);

function hashDir(dir) {
  const hash = crypto.createHash('sha256');
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name === '.DS_Store') continue;
      const full = path.join(d, e.name);
      const name = rel ? `${rel}/${e.name}` : e.name;
      if (fs.statSync(full).isDirectory()) walk(full, name);
      else hash.update(name).update(SEPARATOR).update(fs.readFileSync(full)).update(SEPARATOR);
    }
  };
  try { walk(dir, ''); return hash.digest('hex'); } catch { return null; }
}

/** True when both paths are the same folder, or two folders with the same files. */
export function sameSkill(a, b) {
  try { if (fs.realpathSync(a) === fs.realpathSync(b)) return true; } catch { return false; }
  const ha = hashDir(a);
  return ha !== null && ha === hashDir(b);
}

export async function listAgyPlugins(agy, { env, cwd } = {}) {
  if (!agy) return [];
  const r = await runCommand(agy.command, ['plugin', 'list', '--json'], { timeoutMs: 30_000, env, cwd });
  if (r.code !== 0) return [];
  try {
    const list = JSON.parse(r.stdout);
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}

function readNames(dir) {
  try { return fs.readdirSync(dir).sort(); } catch { return []; }
}

/**
 * Old copies of Claude skills on the Antigravity side:
 * - disable: plugins `agy plugin import claude` copied in, still enabled
 * - move: real folders in ~/.gemini/skills named like a Claude skill (links into Claude stay)
 * - differ: folders in ~/.agents/skills that another tool manages and that differ from Claude's
 */
export function findDuplicates({ env = process.env, sources, index, agyPlugins = [] }) {
  const claudePlugins = new Set(sources.plugins.map((p) => p.name));
  const imports = readJson(path.join(geminiDir(env), 'config', 'import_manifest.json'), {})?.imports ?? [];
  const imported = new Set(imports.filter((i) => i?.source === 'claude-code').map((i) => i.name));
  const disable = agyPlugins
    .filter((p) => p && p.enabled && imported.has(p.name) && claudePlugins.has(p.name))
    .map((p) => p.name)
    .sort();
  const move = [];
  const copies = path.join(geminiDir(env), 'skills');
  for (const name of readNames(copies)) {
    if (!index.has(name)) continue;
    const from = path.join(copies, name);
    const st = fs.lstatSync(from);
    if (st.isDirectory() && !st.isSymbolicLink()) move.push({ name, from });
  }
  const differ = [];
  for (const name of readNames(agentsSkillsDir(env))) {
    const p = path.join(agentsSkillsDir(env), name);
    if (index.has(name) && !sameSkill(p, index.get(name))) differ.push({ name, path: p });
  }
  return { disable, move, differ };
}

export const hasWork = (dup) => Boolean(dup && (dup.disable.length || dup.move.length));

function moveDir(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try { fs.renameSync(from, to); }
  catch (e) {
    if (e.code !== 'EXDEV') throw e;
    fs.cpSync(from, to, { recursive: true });
    fs.rmSync(from, { recursive: true, force: true });
  }
}

export async function applyDuplicates({ dup, agy, env, cwd, backupRoot }) {
  const actions = [];
  const failures = [];
  for (const m of dup.move) {
    const to = path.join(backupRoot, 'gemini-skills', m.name);
    try {
      moveDir(m.from, to);
      actions.push({ type: 'move', from: m.from, to });
    } catch (e) { failures.push(`could not move ${m.from}: ${e.message}`); }
  }
  for (const name of dup.disable) {
    const r = agy
      ? await runCommand(agy.command, ['plugin', 'disable', name], { timeoutMs: 60_000, env, cwd })
      : { code: 1, stdout: '', stderr: 'the Antigravity CLI was not found' };
    if (r.code === 0) actions.push({ type: 'disable-plugin', name });
    else failures.push(`could not disable the Antigravity copy of ${name}: ${(r.stderr || r.stdout).trim()}`);
  }
  return { actions, failures };
}

/** Reverse recorded actions, newest first. A folder the user re-created is never overwritten. */
export async function undoActions({ actions, agy, env, cwd }) {
  const done = [];
  const failures = [];
  for (const a of [...actions].reverse()) {
    if (a.type === 'move') {
      if (fs.existsSync(a.from)) {
        failures.push(`${a.from} exists again, so its backup ${a.to} was left in place`);
        continue;
      }
      try {
        moveDir(a.to, a.from);
        done.push(`restored ${a.from}`);
      } catch (e) { failures.push(`could not restore ${a.from}: ${e.message}`); }
    } else if (a.type === 'disable-plugin') {
      const r = agy ? await runCommand(agy.command, ['plugin', 'enable', a.name], { timeoutMs: 60_000, env, cwd }) : { code: 1 };
      if (r.code === 0) done.push(`re-enabled the Antigravity copy of ${a.name}`);
      else failures.push(`could not re-enable the Antigravity copy of ${a.name}`);
    }
  }
  return { done, failures };
}
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `node --test tests/duplicates.test.mjs`
Expected: 6 tests pass.

- [ ] **Step 5: Commit**

```bash
git add plugins/qaid/lib/duplicates.mjs tests/fixtures/fake-agy.mjs tests/duplicates.test.mjs
git commit -F - <<'EOF'
Finds the old copies of Claude skills on the Antigravity side, moves them into a backup, turns off the plugins Antigravity imported as copies, and can put everything back.

**Features:**
- Stale copies of Claude skills no longer compete with the real ones in Antigravity
- Every cleanup step is recorded, so it can be undone exactly

**Fixes:**
- Links that already point back into Claude, and skills managed by other tools, are never touched

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 5: What Antigravity sees

**Files:**
- Create: `plugins/qaid/lib/verify-skills.mjs`
- Test: `tests/verify-skills.test.mjs`

**Interfaces:**
- Consumes: `runCommand`, `sameSkill`.
- Produces:
  - `listAgySkills(agy, { env, cwd }) → Promise<{ name, path }[]>`, which throws on failure
  - `checkSkills(index, agySkills) → { ok, total, missing: string[], elsewhere: { name, path }[] }`

- [ ] **Step 1: Write the failing tests**

<!-- file: tests/verify-skills.test.mjs -->
```js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox, fakeAgy } from './helpers.mjs';
import { addSkill } from './claude-home.mjs';
import { checkSkills, listAgySkills } from '../plugins/qaid/lib/verify-skills.mjs';

test('every Claude skill must reach Antigravity from its own folder or an identical copy', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const claude = path.join(s.home, 'claude');
  const other = path.join(s.home, 'other');
  for (const n of ['a', 'b', 'c', 'd']) addSkill(claude, n, `claude ${n}`);
  addSkill(other, 'b', 'claude b');
  addSkill(other, 'c', 'changed');
  const index = new Map(['a', 'b', 'c', 'd'].map((n) => [n, fs.realpathSync(path.join(claude, n))]));
  const seen = [
    { name: 'a', path: path.join(claude, 'a', 'SKILL.md') },
    { name: 'b', path: path.join(other, 'b', 'SKILL.md') },
    { name: 'c', path: path.join(other, 'c', 'SKILL.md') },
  ];
  assert.deepEqual(checkSkills(index, seen), { ok: false, total: 4, missing: ['d'], elsewhere: [{ name: 'c', path: path.join(other, 'c', 'SKILL.md') }] });
  assert.equal(checkSkills(new Map([['a', index.get('a')]]), seen).ok, true);
});

test('listAgySkills reads agy -p /skills', async (t) => {
  const s = sandbox(); t.after(s.cleanup);
  addSkill(path.join(s.home, '.gemini', 'skills'), 'zz');
  const skills = await listAgySkills({ command: [process.execPath, fakeAgy] }, { env: s.env });
  assert.deepEqual(skills.map((x) => x.name), ['zz']);
});

test('listAgySkills throws a clear error when agy fails', async () => {
  await assert.rejects(listAgySkills({ command: [process.execPath, path.join(path.sep, 'no-such-dir', 'missing-agy.mjs')] }), /agy \/skills failed/);
});
```

- [ ] **Step 2: Run the tests and see them fail**

Run: `node --test tests/verify-skills.test.mjs`
Expected: FAIL with `Cannot find module` for `lib/verify-skills.mjs`.

- [ ] **Step 3: Write the module**

<!-- file: plugins/qaid/lib/verify-skills.mjs -->
```js
import path from 'node:path';
import { runCommand } from './proc.mjs';
import { sameSkill } from './duplicates.mjs';

/** The skills Antigravity loads, from `agy -p /skills` (no model tokens). */
export async function listAgySkills(agy, { env, cwd } = {}) {
  const r = await runCommand(agy.command, ['-p', '/skills', '--output-format', 'json', '--print-timeout', '60s'], { timeoutMs: 70_000, env, cwd });
  if (r.code !== 0) throw new Error(`agy /skills failed: ${(r.stderr || r.stdout || `exit code ${r.code}`).trim().split('\n')[0]}`);
  let skills;
  try { skills = JSON.parse(r.stdout)?.command?.data?.skills; } catch { /* reported below */ }
  if (!Array.isArray(skills)) throw new Error('agy /skills did not return a skill list');
  return skills.filter((s) => s && typeof s.name === 'string' && typeof s.path === 'string');
}

/** Every Claude skill must reach Antigravity under its own name, read from its Claude folder or an identical copy. */
export function checkSkills(index, agySkills) {
  const byName = new Map(agySkills.map((s) => [s.name, s]));
  const missing = [];
  const elsewhere = [];
  for (const [name, dir] of index) {
    const found = byName.get(name);
    if (!found) missing.push(name);
    else if (!sameSkill(path.dirname(found.path), dir)) elsewhere.push({ name, path: found.path });
  }
  return { ok: !missing.length && !elsewhere.length, total: index.size, missing, elsewhere };
}
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `node --test tests/verify-skills.test.mjs`
Expected: 3 tests pass.

- [ ] **Step 5: Commit**

```bash
git add plugins/qaid/lib/verify-skills.mjs tests/verify-skills.test.mjs
git commit -F - <<'EOF'
Checks what Antigravity actually loads, and reports every Claude skill it is missing or reads from a different copy.

**Features:**
- Qaid proves that Antigravity reads each Claude skill from Claude's own folder

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 6: `qaid sync`, `qaid undo`, the hook, doctor and the setup commands

**Files:**
- Create: `plugins/qaid/lib/sync.mjs`, `plugins/qaid/commands/setup.md`, `plugins/qaid/commands/sync.md`, `plugins/qaid/commands/undo.md`
- Modify: `plugins/qaid/lib/cli.mjs`, `plugins/qaid/lib/hook.mjs`, `plugins/qaid/lib/doctor.mjs`, `tests/commands.test.mjs`
- Test: `tests/sync.test.mjs`

**Interfaces:**
- Consumes: everything from Tasks 2–5, plus `resolveAgy`, `loadConfig` and `stateDir`.
- Produces:
  - `runSync({ env, dryRun, verify, now }) → Promise<report>`, where `report` is `{ dryRun, agyFound, sources, desired, skillCount, duplicates, skillsJson, actions, failures, verification }`
  - `syncEntries({ env }) → { file, changed, owned } | null`
  - `runUndo({ env }) → Promise<{ lines, failures }>`
  - `formatSync(report) → string`
  - CLI: `qaid sync [--dry-run] [--no-verify] [--json]`, which exits 1 on failures or a failed check, and `qaid undo`
  - Slash commands: `/qaid:setup`, `/qaid:sync` and `/qaid:undo`

- [ ] **Step 1: Write the failing tests**

<!-- file: tests/sync.test.mjs -->
```js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox, qaid, agyCalls } from './helpers.mjs';
import { addSkill, addPlugin } from './claude-home.mjs';

const skillsJson = (s) => path.join(s.home, '.gemini', 'config', 'skills.json');
const readEntries = (s) => JSON.parse(fs.readFileSync(skillsJson(s), 'utf8')).entries.map((e) => e.path);
const copy = (s, name) => path.join(s.home, '.gemini', 'skills', name);

function setup(extra = {}) {
  const s = sandbox({ FAKE_AGY_PLUGINS: JSON.stringify([{ name: 'tools', enabled: true }]), ...extra });
  addSkill(path.join(s.configDir, 'skills'), 'alpha');
  const pluginPath = addPlugin(s.configDir, 'tools@market', { skills: ['tool-skill'] });
  addPlugin(s.configDir, 'qaid@qaid', { skills: ['antigravity-driven-development'] });
  addSkill(path.join(s.home, '.gemini', 'skills'), 'alpha', 'old copy');
  fs.mkdirSync(path.join(s.home, '.gemini', 'config'), { recursive: true });
  fs.writeFileSync(path.join(s.home, '.gemini', 'config', 'import_manifest.json'), JSON.stringify({ imports: [{ name: 'tools', source: 'claude-code' }] }));
  return { s, pluginPath };
}

test('a dry run shows the plan and changes nothing', (t) => {
  const { s } = setup(); t.after(s.cleanup);
  const r = qaid(['sync', '--dry-run'], { env: s.env });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Would move 1 old copies out of ~\/\.gemini\/skills into a backup: alpha/);
  assert.match(r.stdout, /Would disable 1 plugins Antigravity imported as copies: tools/);
  assert.equal(fs.existsSync(skillsJson(s)), false);
  assert.ok(fs.existsSync(copy(s, 'alpha')));
});

test('sync shares the Claude folders, cleans up the copies and proves Antigravity reads Claude', (t) => {
  const { s, pluginPath } = setup(); t.after(s.cleanup);
  const r = qaid(['sync'], { env: s.env });
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.deepEqual(readEntries(s), [path.join(s.configDir, 'skills'), path.join(pluginPath, 'skills')]);
  assert.equal(fs.existsSync(copy(s, 'alpha')), false);
  assert.ok(agyCalls(s.logFile).some((c) => c.join(' ') === 'plugin disable tools'));
  assert.match(r.stdout, /✓ Antigravity sees all 2 Claude skills, read from Claude's folders/);
  assert.doesNotMatch(fs.readFileSync(skillsJson(s), 'utf8'), /cache[\\/]+qaid[\\/]+qaid/, "Qaid's own skills are never shared");
});

test('a second sync has nothing left to clean up', (t) => {
  const { s } = setup({ FAKE_AGY_PLUGINS: '[]' }); t.after(s.cleanup);
  qaid(['sync'], { env: s.env });
  const r = qaid(['sync'], { env: s.env });
  assert.match(r.stdout, /was already current/);
  assert.doesNotMatch(r.stdout, /Moved/);
});

test('undo restores the copies, re-enables the imported plugin and removes the skills file', (t) => {
  const { s } = setup(); t.after(s.cleanup);
  qaid(['sync'], { env: s.env });
  const r = qaid(['undo'], { env: s.env });
  assert.equal(r.code, 0, r.stderr);
  assert.match(fs.readFileSync(path.join(copy(s, 'alpha'), 'SKILL.md'), 'utf8'), /old copy/);
  assert.ok(agyCalls(s.logFile).some((c) => c.join(' ') === 'plugin enable tools'));
  assert.equal(fs.existsSync(skillsJson(s)), false);
  assert.match(qaid(['undo'], { env: s.env }).stdout, /Nothing to undo/);
});

test('a different copy managed by another tool is reported and fails the check', (t) => {
  const { s } = setup({ FAKE_AGY_PLUGINS: '[]' }); t.after(s.cleanup);
  addSkill(path.join(s.home, '.agents', 'skills'), 'alpha', 'another tool');
  const r = qaid(['sync'], { env: s.env });
  assert.equal(r.code, 1);
  assert.match(r.stdout, /alpha differs from the Claude skill of the same name/);
  assert.match(r.stdout, /✗ Antigravity is missing 0 and reads 1 from other copies: alpha/);
});

test('skills.json that is not valid JSON stops sync with one line and stays unchanged', (t) => {
  const { s } = setup(); t.after(s.cleanup);
  fs.writeFileSync(skillsJson(s), '{ broken');
  const r = qaid(['sync'], { env: s.env });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /^qaid sync: .*not valid JSON/);
  assert.equal(fs.readFileSync(skillsJson(s), 'utf8'), '{ broken');
});

test('each session start follows a plugin update to its new folder, and touches nothing else', (t) => {
  const { s } = setup(); t.after(s.cleanup);
  qaid(['hook', 'session-start'], { env: s.env });
  const updated = addPlugin(s.configDir, 'tools@market', { version: '2.0.0', skills: ['tool-skill'] });
  qaid(['hook', 'session-start'], { env: s.env });
  assert.deepEqual(readEntries(s), [path.join(s.configDir, 'skills'), path.join(updated, 'skills')]);
  assert.ok(fs.existsSync(copy(s, 'alpha')), 'the hook never moves copies');
  assert.ok(!agyCalls(s.logFile).some((c) => c[0] === 'plugin'), 'the hook never changes plugins');
});

test('doctor reports whether skills are shared', (t) => {
  const { s } = setup(); t.after(s.cleanup);
  assert.match(qaid(['doctor'], { env: s.env }).stdout, /Skills: not shared with Antigravity yet \(run \/qaid:setup\)/);
  qaid(['sync'], { env: s.env });
  assert.match(qaid(['doctor'], { env: s.env }).stdout, /Skills: Antigravity reads 2 Claude folders in place/);
});
```

<!-- edit: tests/commands.test.mjs -->
```text
<<<< FIND
for (const name of ['usage', 'doctor', 'statusline']) {
==== REPLACE
for (const name of ['usage', 'doctor', 'statusline', 'setup', 'sync', 'undo']) {
>>>>
```

- [ ] **Step 2: Run the tests and see them fail**

Run: `node --test tests/sync.test.mjs tests/commands.test.mjs`
Expected: FAIL. `sync` and `undo` are unknown commands (exit 64), and the new command files are missing.

- [ ] **Step 3: Write the sync module, the CLI commands, the hook, doctor and the slash commands**

<!-- file: plugins/qaid/lib/sync.mjs -->
```js
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from './platform.mjs';
import { resolveAgy } from './locate.mjs';
import { loadConfig } from './refresh.mjs';
import { collectSources, claudeSkillIndex } from './sources.mjs';
import { desiredEntries, writeSkillsConfig, removeOwnedEntries, loadSyncState, saveSyncState, geminiDir } from './agy-config.mjs';
import { findDuplicates, applyDuplicates, undoActions, listAgyPlugins, hasWork } from './duplicates.mjs';
import { listAgySkills, checkSkills } from './verify-skills.mjs';

/** Share Claude's skills with Antigravity, clean up old copies, and check the result. */
export async function runSync({ env = process.env, dryRun = false, verify = true, now = new Date() } = {}) {
  const dir = stateDir(env);
  fs.mkdirSync(dir, { recursive: true });
  const agy = resolveAgy({ env, config: loadConfig(env) });
  const sources = collectSources({ env });
  const index = claudeSkillIndex(sources);
  const desired = desiredEntries(sources);
  const duplicates = findDuplicates({ env, sources, index, agyPlugins: await listAgyPlugins(agy, { env, cwd: dir }) });
  const report = { dryRun, agyFound: Boolean(agy), sources, desired, skillCount: index.size, duplicates, skillsJson: null, actions: [], failures: [], verification: null };
  if (dryRun) return report;
  report.skillsJson = writeSkillsConfig({ env, desired });
  if (hasWork(duplicates)) {
    const backupRoot = path.join(dir, 'backups', now.toISOString().replace(/[:.]/g, '-'));
    const { actions, failures } = await applyDuplicates({ dup: duplicates, agy, env, cwd: dir, backupRoot });
    report.actions = actions;
    report.failures = failures;
    if (actions.length) {
      const state = loadSyncState(env);
      saveSyncState(env, { ...state, runs: [...state.runs, { at: now.toISOString(), actions }] });
    }
  }
  if (verify && agy) {
    try { report.verification = checkSkills(index, await listAgySkills(agy, { env, cwd: dir })); }
    catch (e) { report.verification = { ok: false, error: e.message }; }
  }
  return report;
}

/** Keep skills.json current, nothing more. Runs at every session start; never moves or disables anything. */
export function syncEntries({ env = process.env } = {}) {
  if (!fs.existsSync(geminiDir(env))) return null;
  return writeSkillsConfig({ env, desired: desiredEntries(collectSources({ env })) });
}

/** Reverse every recorded cleanup and remove Qaid's entries from skills.json. */
export async function runUndo({ env = process.env } = {}) {
  const dir = stateDir(env);
  const agy = resolveAgy({ env, config: loadConfig(env) });
  const state = loadSyncState(env);
  const lines = [];
  const failures = [];
  for (const run of [...state.runs].reverse()) {
    const r = await undoActions({ actions: run.actions, agy, env, cwd: dir });
    lines.push(...r.done);
    failures.push(...r.failures);
  }
  const removed = removeOwnedEntries({ env });
  if (removed.changed) lines.push(`removed Qaid's entries from ${removed.file}`);
  // Keep the records when something could not be undone, so a later undo can try again.
  saveSyncState(env, { schemaVersion: 1, ownedEntries: [], runs: failures.length ? state.runs : [] });
  return { lines, failures };
}

export function formatSync(r) {
  const lines = [`Claude skills to share: ${r.skillCount} (from your skills folder and ${r.sources.plugins.length} plugins)`];
  for (const s of r.sources.skipped) lines.push(`  skipped ${s.id}: ${s.reason}`);
  const d = r.duplicates;
  if (r.dryRun) {
    lines.push(`Would point Antigravity at ${r.desired.length} Claude folders in ~/.gemini/config/skills.json`);
    if (d.move.length) lines.push(`Would move ${d.move.length} old copies out of ~/.gemini/skills into a backup: ${d.move.map((m) => m.name).join(', ')}`);
    if (d.disable.length) lines.push(`Would disable ${d.disable.length} plugins Antigravity imported as copies: ${d.disable.join(', ')}`);
    if (!hasWork(d)) lines.push('No old copies to clean up');
  } else {
    if (r.skillsJson) lines.push(r.skillsJson.changed ? `Updated ${r.skillsJson.file}` : `${r.skillsJson.file} was already current`);
    const moved = r.actions.filter((a) => a.type === 'move');
    const disabled = r.actions.filter((a) => a.type === 'disable-plugin');
    if (moved.length) lines.push(`Moved ${moved.length} old copies into ${path.dirname(path.dirname(moved[0].to))}`);
    if (disabled.length) lines.push(`Disabled the Antigravity copies of: ${disabled.map((a) => a.name).join(', ')}`);
    for (const f of r.failures) lines.push(`! ${f}`);
  }
  for (const x of d.differ) lines.push(`! ${x.path} differs from the Claude skill of the same name; another tool manages it, so it was left alone`);
  if (!r.agyFound) lines.push('! The Antigravity CLI was not found, so imported copies could not be checked. Run /qaid:doctor.');
  const v = r.verification;
  if (v?.error) lines.push(`! Could not check what Antigravity sees: ${v.error}`);
  else if (v?.ok) lines.push(`✓ Antigravity sees all ${v.total} Claude skills, read from Claude's folders`);
  else if (v) lines.push(`✗ Antigravity is missing ${v.missing.length} and reads ${v.elsewhere.length} from other copies: ${[...v.missing, ...v.elsewhere.map((e) => e.name)].slice(0, 12).join(', ')}`);
  if (!r.dryRun) lines.push('Undo everything with: qaid undo');
  return lines.join('\n');
}
```

<!-- edit: plugins/qaid/lib/cli.mjs -->
```text
<<<< FIND
import { runCommand } from './proc.mjs';
==== REPLACE
import { runCommand } from './proc.mjs';
import { runSync, runUndo, formatSync } from './sync.mjs';
>>>>
<<<< FIND
  qaid update-agy                     Update the Antigravity CLI
==== REPLACE
  qaid update-agy                     Update the Antigravity CLI
  qaid sync [--dry-run] [--json]      Share Claude's skills with Antigravity and clean up old copies
  qaid undo                           Reverse everything qaid sync changed
>>>>
<<<< FIND
  async 'update-agy'({ env }) {
==== REPLACE
  async sync({ flags, env }) {
    const report = await runSync({ env, dryRun: flags.has('--dry-run'), verify: !flags.has('--no-verify') });
    out(flags.has('--json') ? JSON.stringify(report, null, 2) : formatSync(report));
    return report.failures.length || report.verification?.ok === false ? 1 : 0;
  },

  async undo({ env }) {
    const { lines, failures } = await runUndo({ env });
    out(lines.length ? lines.join('\n') : 'Nothing to undo.');
    for (const f of failures) err(`! ${f}`);
    return failures.length ? 1 : 0;
  },

  async 'update-agy'({ env }) {
>>>>
```

<!-- edit: plugins/qaid/lib/hook.mjs -->
```text
<<<< FIND
import { sessionNotice } from './format.mjs';
==== REPLACE
import { sessionNotice } from './format.mjs';
import { syncEntries } from './sync.mjs';
>>>>
<<<< FIND
    installLauncher(dir, pluginRoot());
==== REPLACE
    installLauncher(dir, pluginRoot());
    // Follow plugin updates to their new folders. Problems here are reported by /qaid:doctor.
    try { syncEntries({ env }); } catch { /* left for doctor */ }
>>>>
```

<!-- edit: plugins/qaid/lib/doctor.mjs -->
```text
<<<< FIND
import { isQaidStatusline } from './statusline.mjs';
==== REPLACE
import { isQaidStatusline } from './statusline.mjs';
import { collectSources } from './sources.mjs';
import { desiredEntries, skillsJsonPath } from './agy-config.mjs';
>>>>
<<<< FIND
  const settings = readJson(path.join(claudeConfigDir(env), 'settings.json'), {}) ?? {};
==== REPLACE
  const desired = desiredEntries(collectSources({ env }));
  const listed = (readJson(skillsJsonPath(env), {})?.entries ?? []).map((e) => e?.path);
  const shared = desired.length > 0 && desired.every((p) => listed.includes(p));
  add({ id: 'skills', ok: true, blocking: false, detail: shared ? `Skills: Antigravity reads ${desired.length} Claude folders in place` : 'Skills: not shared with Antigravity yet (run /qaid:setup)' });

  const settings = readJson(path.join(claudeConfigDir(env), 'settings.json'), {}) ?? {};
>>>>
```

<!-- file: plugins/qaid/commands/setup.md -->
````markdown
---
description: Set up Qaid - check Antigravity, share Claude's skills with it, and add the quota status line
allowed-tools: Bash(node:*)
---

Set up Qaid in four steps. Use the Bash tool for each command. In PowerShell, use "$env:USERPROFILE\.claude\qaid\bin\qaid.mjs" in place of the path below.

1. Run `node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/qaid/bin/qaid.mjs" doctor` and handle every item marked ✗, as /qaid:doctor describes. Stop if the Antigravity CLI is still missing or signed out.
2. Run `node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/qaid/bin/qaid.mjs" sync --dry-run` and show the output in a code block. If it would move copies or disable plugins, ask the user whether to go ahead. Explain that the copies go into a backup in ~/.claude/qaid/backups, and that `qaid undo` puts everything back.
3. After the user agrees, or when there is nothing to clean up, run `node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/qaid/bin/qaid.mjs" sync` and show the output. If it reports ✗ or !, explain each line in plain words.
4. Offer /qaid:statusline if doctor said the status line is not installed.

Finish with one sentence: Antigravity now reads Claude's skills in place, and new or updated Claude plugins are picked up at the start of every session.
````

<!-- file: plugins/qaid/commands/sync.md -->
````markdown
---
description: Share Claude's skills with Antigravity again and check what Antigravity sees
allowed-tools: Bash(node:*)
---

Run this with the Bash tool:

node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/qaid/bin/qaid.mjs" sync

In PowerShell, use "$env:USERPROFILE\.claude\qaid\bin\qaid.mjs" in place of the path above.

Show the output in a code block. Explain each line marked ✗ or ! in one plain sentence.
````

<!-- file: plugins/qaid/commands/undo.md -->
````markdown
---
description: Undo Qaid's skill sharing - restore the old Antigravity copies and remove Qaid's entries
allowed-tools: Bash(node:*)
---

Ask the user to confirm first: undo puts the old copies of Claude skills back into Antigravity, turns the imported Claude plugins back on in Antigravity, and stops Antigravity from reading Claude's folders.

After they confirm, run this with the Bash tool:

node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/qaid/bin/qaid.mjs" undo

In PowerShell, use "$env:USERPROFILE\.claude\qaid\bin\qaid.mjs" in place of the path above.

Show the output in a code block.
````

- [ ] **Step 4: Run the tests and see them pass**

Run: `npm run verify`
Expected: `verify passed`.

- [ ] **Step 5: Commit**

```bash
git add -A plugins tests
git commit -F - <<'EOF'
Adds skill sharing to Claude Code: one setup command shares Claude's skills with Antigravity, cleans up the old copies after asking, checks the result, and can be undone. Every new session keeps the sharing current after plugin updates.

**Features:**
- The setup command checks Antigravity, shares Claude's skills and offers the quota status line
- Antigravity picks up new and updated Claude plugins at the start of every session
- One command undoes all of Qaid's changes to Antigravity
- The setup check reports whether Claude's skills are shared

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 7: Docs, the live run and the release

**Files:**
- Modify: `README.md`, `docs/superpowers/plans/2026-11-28-qaid-roadmap.md`, `docs/superpowers/specs/2026-11-28-qaid-design.md`

- [ ] **Step 1: Update the docs**

- README: add "Skill sharing" to "What works today", and mark phase 2 as released in the status table.
- Roadmap: mark phase 2 done and phase 3 next, and remove the four carried-over items fixed in Task 1.
- Spec section 7: record the probe results above (the plain names once imported copies are disabled, the folders declared by plugin.json, Qaid excluded, and the App fallback moved to phase 5).

- [ ] **Step 2: Run sync on this machine**

1. Run `qaid sync --dry-run` through the installed launcher and read the plan.
2. Run `qaid sync`. Expected: `✓ Antigravity sees all N Claude skills, read from Claude's folders`.
3. Spot-check `agy -p /skills`: `brainstorming` and `agents-sdk` resolve under `~/.claude`.

- [ ] **Step 3: Release**

Follow [docs/git-guide.md](../../git-guide.md): `node scripts/release.mjs prepare`, then the pull request `Merging ft/qaid into main`, a merge commit, and `node scripts/release.mjs publish`.
