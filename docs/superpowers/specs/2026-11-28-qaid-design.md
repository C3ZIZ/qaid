# Qaid (قائد): design

Date: 2026-11-28
Status: approved 2026-11-28
Plugin name: `qaid`, display name Qaid (قائد)
Repository: `qaid`. Bridge CLI: `qaid` (قائد, "leader").
The project was first named Claude Leader. Claude Code reserves plugin names that start with `claude-` for Anthropic, so the plugin, its commands and its state folder are all named `qaid`.

## 1. Goal

Claude Opus is the master agent. It plans, writes task briefs, reviews and merges. Antigravity models do the implementation, which saves Claude tokens. When Antigravity quota runs out, work falls back to normal Claude subagents.

Success means:

1. Opus sends each implementation task in a plan to an Antigravity model and effort level that fit the task. Opus does this automatically and shows the user the routing table without waiting for approval.
2. Every task passes free checks, an Antigravity review, and a final Claude review before it is committed.
3. The user always sees how much of each Antigravity quota (5-hour and weekly, for each model group) is used, remaining, and estimated per task, without checking Antigravity by hand.
4. When a quota group runs low, tasks move to the other group, then to Claude subagents, one task at a time.
5. Antigravity reads the skills installed in Claude Code where they live. It never copies, edits or deletes them. This works on macOS, Linux and Windows.
6. Setup finds Antigravity in any form (App, IDE extension or CLI), relies on the CLI, and installs the CLI with the user's consent when it is missing.
7. The project is public on GitHub and updates through the Claude Code plugin marketplace.

## 2. Verified facts

These were checked on 2026-11-28 against `agy` 1.5.19 on macOS. The design depends on them, and section 13 lists the ones still to confirm.

| Fact | Evidence |
| --- | --- |
| `agy -p "<prompt>" --model <id> --mode accept-edits --output-format json` runs a task headless. It returns `status`, `conversation_id`, `response`, `num_turns` and `usage` (input, output, thinking, cache and total tokens). | A trial task on a Flash model wrote a file and returned `SUCCESS`. It used about 22.7k input tokens, the fixed cost of the system prompt and skill list. |
| `agy -p /usage --output-format json` returns quota at zero token cost: one group per quota pool, each with `5h` and `weekly` buckets holding `remaining_fraction` and `reset_time`. | Live output showed two groups: "Gemini Models" and "Claude and GPT models". |
| `agy -p /skills --output-format json` lists every loaded skill with its resolved `path`, at zero token cost. | Live output listed 98 skills. |
| `agy models` lists the model IDs the account may use. The effort level is part of the ID, for example `gemini-4-hydrogen-high`. | Live output. |
| A global `~/.gemini/config/skills.json` with `entries: [{ "path": "<dir>" }]` makes Antigravity load skills from that directory in place, scanning one level deep. | A probe skill outside every Antigravity folder appeared in `/skills` with its original path. The probe file was removed afterwards. |
| A workspace `.agents/skills.json` cannot point outside the workspace. | The `agy` log reported "escapes workspace root". |
| Declared entries in a global `skills.json` have the lowest priority. Copies in `~/.gemini/skills`, `~/.gemini/config/plugins` or `~/.agents/skills` win on a name collision. | The built-in `agy-customizations` documentation. |
| `agy plugin import claude` copies Claude plugins into `~/.gemini/config/plugins/`, and `agy plugin disable <name>` turns one off. | The import manifest and `agy plugin list --json` on this machine. |
| A weekly quota error stops a turn at once. `agy` retries rate and capacity errors itself for up to 4 minutes. | The `agy` changelog. |
| Install commands: `curl -fsSL https://antigravity.google/cli/install.sh \| bash` (macOS, Linux) installs to `~/.local/bin/agy`. `irm https://antigravity.google/cli/install.ps1 \| iex` (Windows) installs to `%LOCALAPPDATA%\agy\bin`. | Antigravity getting-started docs. |
| The VS Code extension downloads its own copy of `agy` into `~/.gemini/bin/agy`. The App, the extensions and the CLI share one sign-in. | This machine, and the install docs. |
| Gemini 4 Argon, Gemini 3.8 Flash, GPT-OSS-120b and the Claude 4.6 models leave Antigravity on 2026-11-30. | Antigravity models documentation. |

## 3. Scope

In scope for version 1:

- A Claude Code plugin with skills, commands, a SessionStart hook and a status line.
- A bridge program, `qaid`, that does all mechanical work.
- Skill sharing through the global `skills.json`, with duplicate cleanup and undo.
- Quota-aware routing, dispatch, three review gates and fallback.
- macOS, Linux and Windows.

Out of scope for version 1:

- An MCP server.
- Codex, Cursor or any master agent other than Claude Code.
- Routing that rewrites its own model table. Version 1 only suggests changes.
- Syncing project-scoped Claude plugins.
- Linux App support beyond the CLI.

## 4. Architecture

Opus drives Antigravity through one program, `qaid`, which it runs with the Bash tool, often in the background. `qaid` finds `agy`, reads quota, writes the skill config, runs tasks, runs checks, asks the Antigravity reviewer, and records costs. It returns a short JSON summary, so Opus pays only for writing the brief and reading the result.

Two alternatives were rejected:

- **MCP server.** Its tool schemas load into every session, long tasks hit tool timeouts, and parallel dispatch is awkward.
- **A Claude subagent per task.** Every task would pay Claude tokens twice, and detail would be lost between the subagent and Opus.

`qaid` is plain Node.js (ES modules) with no npm dependencies. It behaves the same on every operating system and handles JSON and child processes well. Claude Code users almost always have Node, and setup reports a clear error when it is missing.

## 5. Repository layout

The repository is its own Claude Code marketplace.

```text
qaid/
├── .claude-plugin/marketplace.json
├── plugins/qaid/
│   ├── .claude-plugin/plugin.json
│   ├── bin/qaid.mjs                 entry point and subcommand dispatch
│   ├── lib/
│   │   ├── locate.mjs              find, install and version-check agy
│   │   ├── quota.mjs               read /usage, normalize, cache
│   │   ├── models.mjs              read and cache `agy models`
│   │   ├── sync.mjs                write skills.json, dedupe, back up, undo
│   │   ├── router.mjs              task profile to model, quota-aware
│   │   ├── dispatch.mjs            worktree, run agy, timeout, resume
│   │   ├── verify.mjs              run project checks, collect the diff
│   │   ├── review.mjs              Antigravity reviewer pass
│   │   ├── ledger.mjs              per-task cost and estimates
│   │   ├── state.mjs               state folder, locking, atomic writes, migrations
│   │   └── platform.mjs            paths and process spawning per OS
│   ├── schemas/                    JSON schemas for the report and the review verdict
│   ├── skills/
│   │   ├── antigravity-driven-development/SKILL.md
│   │   └── writing-antigravity-briefs/SKILL.md
│   ├── commands/                   setup, usage, sync, doctor, undo
│   ├── hooks/hooks.json            SessionStart
│   └── config/routing.default.json
├── tests/                          node:test suites and recorded agy fixtures
├── scripts/                        verify and release scripts
├── docs/                           git guide, specs, plans
├── CLAUDE.md                       with AGENTS.md and GEMINI.md as symlinks to it
├── README.md
├── CHANGELOG.md
└── LICENSE                         MIT
```

Each `lib/` module has one job and is tested alone against recorded `agy` output. Skills and commands tell Opus when and why. `qaid` does the how.

### State

`/plugin update` replaces the plugin folder, so state lives in `~/.claude/qaid/`:

| File | Contents |
| --- | --- |
| `config.json` | User overrides: `agyPath`, quota reserves, model table overrides, opt-in flags. |
| `quota-cache.json` | The last normalized `/usage` snapshot and when it was read. |
| `models-cache.json` | The last `agy models` list and when it was read. |
| `ledger.jsonl` | One line per dispatch: task, model, size, tokens, quota before and after, review rounds, outcome. |
| `sync-state.json` | The `skills.json` entries this plugin owns and every change it made. |
| `backups/<timestamp>/` | Anything sync moved, plus earlier copies of edited files. |
| `bin/qaid.mjs` | A stable launcher. It reads `plugin-root.txt` and runs the CLI of the installed plugin version. The status line, commands and skills call this path, because the plugin's own folder changes with every update and `${CLAUDE_PLUGIN_ROOT}` is only certain to work in hooks. |
| `plugin-root.txt` | The current plugin folder, rewritten by every SessionStart hook run. |

Every file has a `schemaVersion`. `qaid` migrates older files on start and backs them up first. Writes go to a temporary file followed by a rename, under a lock file.

## 6. Finding and installing Antigravity

`qaid` looks for the CLI in this order:

1. `agyPath` in `config.json`.
2. `agy` on `PATH`.
3. `~/.local/bin/agy`.
4. `~/.gemini/bin/agy` (the IDE extension's copy).
5. `%LOCALAPPDATA%\agy\bin\agy.exe` on Windows.

`doctor` also reports the App (`/Applications/Antigravity.app` on macOS, the user Programs folder on Windows) and the VS Code extension (`~/.vscode/extensions/google.google-antigravity-*`).

| Situation | Behavior |
| --- | --- |
| No CLI | Setup asks, then runs the official installer for the operating system. It never installs without asking. |
| CLI older than 1.5.19, the oldest tested version | Setup runs `agy update`, then checks the version again. |
| Not signed in | `/usage` fails. Setup tells the user to run `agy` once in a terminal to sign in through the browser. Opus cannot do this for the user. |
| API-key mode | `/usage` exits with code 2. Quota shows as "unknown", and the ledger records tokens only. |
| No Node.js | Commands and hooks stop with a message that names the fix. |

## 7. Skill sharing

`qaid sync` makes Claude Code the single source of skills for Antigravity.

1. Collect sources:
   - `~/.claude/skills/`
   - every plugin in `~/.claude/plugins/installed_plugins.json` with user scope that `~/.claude/settings.json` enables
2. For each plugin, use the skills folder its `plugin.json` declares, or `skills/` by default.
3. Write one entry per source folder into `~/.gemini/config/skills.json`, merging with entries the plugin does not own.
4. Handle duplicates as below.
5. Verify through `agy -p /skills --output-format json`. Each Claude skill must resolve to a real path under `~/.claude`. If any does not, report the missing names and exit non-zero.

The SessionStart hook runs `qaid sync --quiet`, which rewrites `skills.json` only when its contents would change. `/qaid:sync` runs the same sync on demand, for example after installing a plugin mid-session.

### What the phase 2 probes found (agy 1.5.19)

- Entries in `skills.json` load with plain skill names, but only when no other source has the same name. While the imported Claude plugins were still enabled, skills from plugin folders got path-shaped names. Disabling the imported copies is therefore required, not just tidy.
- In practice, the declared Claude folders won over the copies in `~/.gemini/skills`, against the documented priority. The copies are moved out anyway, so the result does not depend on that order.
- A plugin's `plugin.json` may declare extra skill folders (for example `"skills": "./.claude/skills/"`). These count together with the default `skills/` folder.
- Registering Claude plugins through `plugins.json` names them after their version folder (`1.0.0:…`), so it is not used.
- **The live run (2026-11-28) found two more rules:**
  - Antigravity gives a skill a path-shaped name whenever its entry path contains a folder named `plugins`, and every Claude plugin lives under `~/.claude/plugins`. So each plugin skills folder is listed through a link in `~/.claude/qaid/skill-links/<plugin>`, which points at Claude's real folder: a symlink, or a junction on Windows. Nothing is copied, and Claude's folders are never written. A plugin update only re-points its link.
  - Disabled plugins still claim their skill names. So the imported Claude plugin folders also move from `~/.gemini/config/plugins` into the backup, and undo moves them back and re-enables them.
- Result on this machine: `✓ Antigravity sees all 91 Claude skills, read from Claude's folders`.
- Qaid's own plugin is never shared, so an Antigravity agent can never start dispatching work to Antigravity.

### Duplicates

The user chose to back up, then disable.

| Location | Action |
| --- | --- |
| Claude plugins imported into `~/.gemini/config/plugins/` (source `claude-code` in the import manifest) | `agy plugin disable <name>`, recorded in `sync-state.json`. |
| Real directories in `~/.gemini/skills/` whose name matches a Claude skill | Moved to `backups/<timestamp>/`. |
| Symlinks in `~/.gemini/skills/` that point into `~/.claude/` | Left alone, because they already read the live skill. |
| `~/.agents/skills/` (managed by the `npx skills` tool and shared with other agents) | Never changed. Identical content is fine. Different content is reported. |
| Skills that exist only in Antigravity | Left alone. |

`qaid undo` restores the latest backup, re-enables the disabled plugins and removes this plugin's `skills.json` entries.

### Edge cases

| Case | Handling |
| --- | --- |
| A plugin update changes its versioned install path | The next sync replaces the old path. |
| The same plugin is installed from two marketplaces | Keep the enabled one, or the newest if both are enabled. Skip the other. |
| Project-scoped Claude plugins | Skipped, because a workspace `skills.json` cannot point outside the project. `doctor` lists them. |
| The App ignores the global `skills.json` | Fallback: one link per skill in the App's skills folder, a symlink on macOS and Linux and a directory junction (`mklink /J`, no administrator rights) on Windows. Used only when `doctor` shows the App cannot see the skills. |
| An Antigravity agent writes into `~/.claude` | Prevented three ways. Briefs forbid it. Antigravity settings deny writes there. A checksum list of the skill folders, compared after each dispatch, warns if anything changed. |

## 8. Models and routing

### Task profile

Opus tags each plan task with:

- size: S, M or L
- risk: low, med or high
- kind: mechanical, feature, ui, tests, refactor or docs
- parallel: whether the task is independent of the others

### Default table

`config/routing.default.json` lists candidates in order. The user's `config.json` overrides it.

| Profile | First | Second | Third (other quota group) |
| --- | --- | --- | --- |
| Mechanical: docs, boilerplate, renames, dependency bumps | `gemini-4-hydrogen-medium` | `gemini-4-hydrogen-high` | `claude-sonnet-5-5-medium` |
| Tests, or a small feature (S) | `gemini-4-hydrogen-high` | `gemini-4-neon-medium` | `claude-sonnet-5-5-high` |
| Feature or refactor (M) | `gemini-4-neon-high` | `gemini-4-hydrogen-xhigh` | `claude-sonnet-5-5-high` |
| Large multi-file work (L) | `gemini-pro-orchestrator-neon` | `gemini-4-neon-xhigh` | `claude-sonnet-5-5-high` |
| Hard logic, high risk, or debugging | `gemini-4-carbon-high` | `gemini-4-neon-xhigh` | `claude-opus-5-5-high` |
| Antigravity reviewer | `claude-opus-5-5-high` | `gemini-4-carbon-high` | `gemini-4-neon-high` |

Why these defaults:

- Hydrogen is the fastest and cheapest model, made for routine work.
- Neon is Antigravity's default model. It scores close to Carbon for about a third less per task.
- Carbon reasons most deeply on a single model.
- Orchestrator plans with Neon and executes with Hydrogen, using less quota than the planner alone.
- The reviewer comes from the other quota group, so reviews do not drain the implementers' quota, and a different model family catches different mistakes.

### Keeping the table current

- The router checks every candidate against the cached `agy models` list. The cache refreshes daily and at session start. A candidate missing from the account is skipped, with a warning in the routing table and in `doctor`.
- Table entries may carry a `retires` date. `doctor` warns within 7 days of it, and the router skips the entry after it.
- Each plugin release ships a new default table. User overrides always win.
- The ledger tracks how often each model passes review on the first try. `/qaid:usage` shows these rates and suggests table changes. Version 1 never edits the table itself.

### Using quota

Before each dispatch, the router takes the cached snapshot, or a fresh one when the cache is older than 2 minutes. It skips a candidate whose group is below the reserve: 10% of the 5-hour bucket or 15% of the weekly bucket, both configurable. When every Antigravity candidate is out, the task falls back to Claude. The router waits instead only when the blocking 5-hour bucket resets within 20 minutes and the weekly bucket is above its reserve.

### Estimates

After each dispatch, the ledger records the drop in `remaining_fraction` for the model's group. When dispatches in the same group overlap, the drop is split between them by total tokens. The estimate for a task is the median drop for its model and size. Until a pair has 3 records, the estimate comes from tokens and is labeled `~est`.

## 9. Workflow

The `antigravity-driven-development` skill applies when Opus executes an implementation plan. It replaces the implementer step of subagent-driven development and keeps that workflow's review discipline.

1. **Preflight.** `qaid preflight` returns quota, available models, sync status and `agy` health. When Antigravity is unusable, Opus says why and runs the plan with Claude subagents.
2. **Routing table.** Opus tags the tasks and `qaid route` fills in model, estimated cost and projected quota. Opus may override a choice and gives the reason. Opus shows the table to the user and continues without waiting:

   ```text
   #  Task                Size Risk  Model                   Est   Group
   1  Add config loader   S    low   gemini-4-hydrogen-high  ~2%   Gemini
   2  Router + fallback   M    high  gemini-4-carbon-high    ~6%   Gemini
      Reviewer                       claude-opus-5-5-high    ~1%   Claude+GPT
   Quota now: Gemini 5h 100% weekly 54% | Claude+GPT 100% / 100%
   Projected: Gemini 5h 82% weekly 49%
   ```

3. **Brief.** Opus writes one brief per task, following `writing-antigravity-briefs`. Antigravity cannot see Claude's conversation, so the brief must stand alone:
   - goal, and the path of the plan file
   - exact file paths
   - signatures and interfaces
   - acceptance criteria and test commands
   - skills to use, by name
   - constraints: work only in the worktree, never write to `~/.claude`, never include secret values, do not commit
4. **Dispatch.** `qaid dispatch` creates a git worktree and branch for the task and runs
   `agy -p <brief> --model <id> --mode auto --output-format json --json-schema schemas/report.schema.json --print-timeout <by size>`.
   The report schema requires `status`, `summary`, `files_changed`, `tests_run` and `concerns`. Opus runs independent tasks in parallel in the background.
5. **Gate 0, free.** `qaid` runs the project's build, test and lint commands. It checks that the diff is not empty, stays within the files the brief allows, and left the skill checksums unchanged.
6. **Gate 1, Antigravity reviewer.** The reviewer receives the brief, the diff and the check output, and returns a verdict that follows `schemas/review.schema.json`: `verdict`, plus `issues` with `severity`, `file`, `line` and `fix`. Issues go back into the implementer's conversation with `--conversation <id>`.
7. **Gate 2, Claude, always.** Opus reads the Gate 1 verdict and the diff.
   - For low-risk tasks, Opus reads the diff summary, the key changes and the verdict.
   - For high-risk tasks, or when Gate 1 raised concerns, Opus reads the full diff and may dispatch a Claude code-review subagent.
   - Opus's findings go back to the same Antigravity conversation as a fix list.
8. **Commit and merge.** After Gate 2, `qaid` commits the task branch, and Opus merges task branches one at a time. Opus resolves small conflicts and sends large ones back to Antigravity with the conflict as context. After the last task, Opus runs the full test suite and reviews the whole change.
9. **Summary.** Opus reports, per task, the model, review rounds, quota spent and any fallback, then quota before and after the run.

### Failures

| Failure | Response |
| --- | --- |
| Quota error during a run | Mark the group exhausted, keep the worktree, and route the same brief to the next candidate. |
| Capacity or rate errors | `agy` retries them itself; `qaid` logs them. |
| Timeout | Stop the run, resume once with `--conversation <id>` and the prompt "continue", then move up one model. |
| `SUCCESS` with no diff, or tests not run | Treat as a failure. |
| Review issues | Up to 2 fix rounds in the same conversation, then one higher model, then Claude fallback. |
| `agy` crash or invalid JSON | Record the log path, retry once, then fall back. |
| Fallback | Opus continues the task with Claude subagents, using subagent-driven development when it is installed and a Sonnet implementer otherwise. |

## 10. Usage display

All four places read the same cached snapshot.

- **Status line.** `qaid statusline` reads only the cache, so it is instant and costs no tokens. When the cache is older than 5 minutes, it starts a detached refresh. Example: `AG Gemini 5h 100% wk 54% ↻6d | C+G 100/100`. It shows yellow below 30% and red below 15%. Setup asks before editing `~/.claude/settings.json`. When the user already has a status line, setup wraps it so the user's output comes first.
- **Session start.** The hook syncs skills and refreshes quota with a 10-second limit, using the cache when time runs out. It shows one line to the user and passes the same line to Claude as context. It warns when a group is below 20% or a model in the table retires within 7 days.
- **Routing table.** It shows quota before, projected quota after, and, at the end, actual quota after.
- **`/qaid:usage`.**
  - a bar and reset countdown per group
  - this session's cost per task
  - median cost by model and size
  - how many tasks of each size fit before the next reset
  - first-pass review rates and suggested table changes

## 11. Platforms and safety

### Platforms

- **Paths.** All paths come from `os.homedir()` and `path`, plus `%LOCALAPPDATA%` on Windows.
- **Process spawning.** `qaid` starts `agy` or `agy.exe` directly with an argument list, never through a shell.
- **Briefs.** They go to `agy` through a file or standard input, never as one long argument, because Windows limits command lines to about 32,000 characters.
- **Hooks.** They run `node "${CLAUDE_PLUGIN_ROOT}/bin/qaid.mjs" <subcommand>`.

### Safety

- The plugin sends no telemetry and makes no network calls beyond those `agy` makes itself.
- The installer runs only from `antigravity.google`, and only after the user agrees.
- `--mode auto` runs only inside the task worktree. `--dangerously-skip-permissions` stays off unless `config.json` opts in.
- Antigravity runs get deny rules for `~/.claude/**`, `.env*` files and SSH keys.
- Every change to the user's files (`skills.json`, disabled plugins, the status line in `settings.json`) is backed up and reversible with `qaid undo`.

### Run modes and Google's terms (added 2026-11-30)

Google's Antigravity terms (Section 6) and FAQ do not allow a third-party agent such as Claude Code to drive `agy` under a personal Google sign-in. So Qaid never runs `agy` without a choice the user made:

- **Run modes.** The `antigravity-driven-development` skill asks the user at the start of every run, and `dispatch`, `fix`, `preflight` and `plan-table` take `--mode`:
  - `api`: Qaid runs `agy`, but only when it is connected with a Gemini API key (`modelProvider: "gemini"` in `~/.gemini/antigravity-cli/settings.json` plus `GEMINI_API_KEY`) or a Google Cloud sign-in (`AGY_ADC_AUTH=true`). `lib/access.mjs` reads these without running `agy`.
  - `handoff`: `dispatch` makes the worktree and writes the brief next to it, and the user runs Antigravity. `qaid collect` then runs Gate 0, and Claude reviews. There is no Gate 1. Qaid never runs `agy` in this mode.
  - `full`: the earlier behaviour, under any sign-in, at the user's own risk.
- **Automatic checks** (quota at session start and in the status line, the model list, and the skill check after sync) run `agy` without a run mode. They are off unless the user turns them on with `qaid access auto-checks on`, which `/qaid:setup` asks about.

## 12. Releases, repository conventions and testing

### Git conventions

These follow the git guide in the user's Aziz World repository.

- `main` is always the latest release, and there is no `dev` branch. Nobody pushes to `main`. Changes arrive through pull requests titled `Merging <source> into main`.
- Features branch as `ft/<topic>` and hotfixes as `hotfix/<topic>`, both from `main`. Topics are short, lowercase and hyphenated.
- Commits use the author's global git identity. The repository sets no identity of its own.
- Commit and pull request messages open with a 1–4 sentence summary, followed by **Features:** and **Fixes:** bullets in plain language. They name no files or functions and use no backticks.
- Unlike the Aziz World guide, this repository credits Claude: every commit ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Branches merge into `main` with a merge commit, never a squash or a rebase. Every merge into `main` is a release.
- `CLAUDE.md` holds the project rules, and `AGENTS.md` and `GEMINI.md` are symlinks to it, so Antigravity agents working on this repository follow the same rules.

### Releases

- A merge into `main` is a release. The release script tags the newest commit on `main` as `vYY.MM.DD.HH.MM` in Riyadh time and publishes a GitHub Release with that commit's message as its notes. Tags are never moved or deleted.
- Before tagging, the release script writes a semver-valid version derived from the same time into `plugin.json` and `marketplace.json`: major `YY`, minor month, patch `DDHHMM` as a plain integer. A tag of `v26.11.28.19.39` gives `26.11.281939`. The version only grows, which Claude Code needs to detect updates.
- Users update through marketplace auto-update or `/plugin update`.
- The README lists the range of `agy` versions the release was tested with. `qaid doctor --contract` runs the zero-token commands (`/usage`, `/skills`, `models`) and checks that their output still has the fields `qaid` reads. The parsers ignore unknown fields.

### Testing

- Unit tests use `node:test` with recorded fixtures for `/usage` (signed in, API key, exhausted), `agy models`, `/skills`, several shapes of `installed_plugins.json`, and Windows paths through `path.win32`.
- `scripts/verify.mjs` runs the unit tests and lint, and it must pass before every pull request.
- GitHub Actions runs the same checks on Ubuntu and Windows (Node 20), for pull requests and merges into `main` only, to save CI minutes. macOS is covered by local runs.
- Live tests are opt-in. One set runs only zero-token commands. One smoke test dispatches a tiny task on `gemini-4-hydrogen-low`.
- Windows is also tested by hand in a Windows VM.

## 13. To confirm during planning

Each item gets a short probe before the code that depends on it.

1. **Long briefs.** Find how `agy -p` reads a long prompt: standard input with `--input-format stream-json`, a file reference, or another method.
2. **Deny rules.** Find the exact syntax of Antigravity permission rules for paths (`--settings` and `globalPermissionGrants`).
3. **App and extension.** Check whether the App and the IDE extension read `~/.gemini/config/skills.json`. The extension runs `agy`, so it most likely does.
4. **Unattended commands.** Check that `--mode auto` in `-p` runs terminal commands, such as tests, without prompting.
5. **Update detection.** Check how Claude Code detects plugin updates from the `version` field, and that the timestamp-based version works.
6. **Nested skill folders.** Check how plugins that keep skills in nested folders (for example `ui-ux-pro-max` under `.claude/skills/`) declare them, so sync finds the right folder.

### Answered (2026-11-28, agy 1.5.19)

- **Item 1, long briefs:** they go in on stdin with no `-p` (`agy --model M --output-format json < brief.md`).
- **Item 2, deny rules:**
  - A `PreToolUse` hook does the job instead of permission strings. It ships as the plugin `~/.gemini/config/plugins/qaid-guard` and acts only when `QAID_DISPATCH=1`.
  - A live test confirmed it denies `write_file` and shell writes into `~/.claude`.
  - Task worktrees therefore live in `~/.qaid/worktrees`, outside `~/.claude`.
- **Item 4, unattended commands:** `--mode auto` is not available on every account. Commands then follow the user's Antigravity permission settings. `dispatch.skipPermissions: true` in `config.json` opts in to `--dangerously-skip-permissions`.
- **Item 6, nested skill folders:** see the probe results in section 7.
- **Structured reports:** `--json-schema` returns the parsed object as `structured_output`.

## 14. Sources

- Antigravity: [Choose a model](https://antigravity.google/docs/models/), [Getting started](https://antigravity.google/docs/getting-started), [Installation and auth](https://antigravity.google/docs/install), [CLI reference](https://antigravity.google/docs/cli/reference)
- Gemini 4 comparisons: [Labellerr](https://www.labellerr.com/blog/gemini-4-models-argon-carbon-hydrogen-and-neon-compared/), [TorchTree](https://torchtree.com/en/post/gemini-4-antigravity-model-guide/), [plan access](https://gemini4hydrogen.com/gemini-4-antigravity/)
- [Gemini API deprecations](https://ai.google.dev/gemini-api/docs/deprecations)
- Built-in `agy` documentation: the `agy-customizations` skill, with `docs/json_configs.md` and `docs/plugins.md`
