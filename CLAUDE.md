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
