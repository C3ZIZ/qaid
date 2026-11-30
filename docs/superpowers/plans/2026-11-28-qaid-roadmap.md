# Qaid (قائد): roadmap

**Spec:** [docs/superpowers/specs/2026-11-28-qaid-design.md](../specs/2026-11-28-qaid-design.md)

The work ships in five phases. Each phase ends with something a person can install and use, has its own detailed plan, and merges into `main` through its own pull request. Every merge into `main` is a release.

A phase's detailed plan is written when the phase before it is finished, not now. The probes in spec section 13 and the real behavior of earlier code decide the details of later phases, so writing those details today would mean writing them twice.

| Phase | Status | Delivers | Spec sections | Probes (spec §13) | Plan |
| --- | --- | --- | --- | --- | --- |
| 1. Foundation and quota | **Done**: released 26.11.28 | Installable plugin, `qaid` CLI, quota in the status line, at session start and in `/qaid:usage`, `/qaid:doctor`, CLI install with consent, CI, and the release script (moved here from phase 5) | 5, 6, 10 (quota parts), 11, 12 | none | [phase 1](2026-11-28-qaid-phase-1-foundation-and-quota.md) |
| 2. Skill sharing | **Done** | `qaid sync`, the global `skills.json`, duplicate cleanup with backup and undo, `/qaid:setup`, `/qaid:sync`, `/qaid:undo` | 7 | 3, 6 | [phase 2](2026-11-28-qaid-phase-2-skill-sharing.md) |
| 3. Dispatch engine | **Done** | Model cache and retirement checks, router, worktrees, `qaid dispatch`, Gates 0 and 1, the ledger and estimates, `qaid preflight` and `qaid route` | 8, 9 (dispatch, gates 0–1, failures) | 1, 2, 4 | [phase 3](2026-11-28-qaid-phase-3-dispatch-engine.md) |
| 4. Master workflow | **Done** | The `antigravity-driven-development` and `writing-antigravity-briefs` skills, Gate 2, fallback to Claude subagents, the routing table, ledger data in `/qaid:usage` | 9, 10 | none | [phase 4](2026-11-28-qaid-phase-4-master-workflow.md) |
| Run modes (2026-11-30) | **Done** | `api`, `handoff` and `full` run modes, asked at every run; automatic `agy` checks off by default; `qaid access` and `qaid collect` | 11 (run modes) | none | not planned separately: a direct response to Google's terms |
| 5. Hardening | Not started (to be agreed with the owner) | Windows VM pass, `qaid doctor --contract`, CHANGELOG, the minors carried over below | 11, 12 | 5 | written when phase 4 is merged |

## Carried over from phase 1

The phase 1 final review left these minor issues for later. Phase 2 fixed the two races, the back-off that depended on the cache write, the custom `QAID_HOME` detection and the stack trace on unexpected errors. Phase 5 takes the rest.

- A user status line that prints several lines is cut to its first line.
- A clock set backwards blocks refresh until real time catches up.
- The launcher's fallback stops only the shell of a slow user status line, not its children.
- On Windows, the user's own status line runs in Git Bash. Confirm in the Windows VM that Claude Code does the same.
- The Antigravity App was not installed when phase 2 was built, so it is unconfirmed whether it reads `~/.gemini/config/skills.json`. If it does not, add per-skill links in its skills folder (symlinks, or junctions on Windows), as spec section 7 describes.

## Phase exit checks

1. **Foundation and quota.**
   - Installing the plugin from the local marketplace shows a quota line when a session starts.
   - `/qaid:usage` and `/qaid:doctor` work.
   - The status line shows quota and keeps the user's existing status line.
   - CI passes on Ubuntu, macOS and Windows.
2. **Skill sharing.**
   - `agy -p /skills` resolves every enabled Claude skill to a path under `~/.claude`.
   - No skill is copied.
   - `qaid undo` restores every changed file and plugin state exactly.
3. **Dispatch engine.**
   - A live `qaid dispatch` on `gemini-4-hydrogen-low` completes a small task in a fixture repository through Gates 0 and 1.
   - Quota exhaustion, timeout, empty diff and crash paths are covered by tests that use the fake `agy`.
4. **Master workflow.**
   - Phase 5's tasks are implemented through Qaid itself: Opus routes, Antigravity implements, and Claude reviews.
   - The run summary matches the ledger.
5. **Hardening.**
   - The Windows VM pass shows quota, the status line and dispatch working.
   - A second release is picked up by `/plugin update` on a clean machine.

## Branches

Each phase is built on `ft/qaid`, branched from the latest `main`, and merges into `main` through the pull request `Merging ft/qaid into main` at the end of the phase. That merge is a release, tagged as [docs/git-guide.md](../../git-guide.md) describes. The next phase starts on a fresh `ft/qaid` from the new `main`. There is no `dev` branch.
