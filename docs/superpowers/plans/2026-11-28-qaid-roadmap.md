# Qaid (قائد): roadmap

**Spec:** [docs/superpowers/specs/2026-11-28-qaid-design.md](../specs/2026-11-28-qaid-design.md)

The work ships in five phases. Each phase ends with something a person can install and use, has its own detailed plan, and merges into `main` through its own pull request. Every merge into `main` is a release.

A phase's detailed plan is written when the phase before it is finished, not now. The probes in spec section 13 and the real behavior of earlier code decide the details of later phases, so writing those details today would mean writing them twice.

| Phase | Delivers | Spec sections | Probes (spec §13) | Plan |
| --- | --- | --- | --- | --- |
| 1. Foundation and quota | Installable plugin, `qaid` CLI, quota in the status line, at session start and in `/qaid:usage`, `/qaid:doctor`, CLI install with consent, CI on three operating systems | 5, 6, 10 (quota parts), 11, 12 (git, testing) | none | [phase 1](2026-11-28-qaid-phase-1-foundation-and-quota.md) |
| 2. Skill sharing | `qaid sync`, the global `skills.json`, duplicate cleanup with backup and undo, `/qaid:setup`, `/qaid:sync`, `/qaid:undo` | 7 | 3, 6 | written when phase 1 is merged |
| 3. Dispatch engine | Model cache and retirement checks, router, worktrees, `qaid dispatch`, Gates 0 and 1, the ledger and estimates, `qaid preflight` and `qaid route` | 8, 9 (dispatch, gates 0–1, failures) | 1, 2, 4 | written when phase 2 is merged |
| 4. Master workflow | The `antigravity-driven-development` and `writing-antigravity-briefs` skills, Gate 2, fallback to Claude subagents, the routing table, ledger data in `/qaid:usage` | 9, 10 | none | written when phase 3 is merged |
| 5. Release | README, CHANGELOG, LICENSE, release script, `qaid doctor --contract`, Windows VM pass, public GitHub repository | 12 | 5 | written when phase 4 is merged |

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
5. **Release.**
   - `/plugin marketplace add <owner>/qaid` followed by `/plugin install qaid@qaid` works on a clean machine.
   - A second release is picked up by `/plugin update`.

## Branches

Each phase is built on `ft/qaid`, branched from the latest `main`, and merges into `main` through the pull request `Merging ft/qaid into main` at the end of the phase. That merge is a release, tagged as [docs/git-guide.md](../../git-guide.md) describes. The next phase starts on a fresh `ft/qaid` from the new `main`. There is no `dev` branch.
