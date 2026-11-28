# Qaid (قائد)

Claude plans and reviews; Antigravity models implement.

Qaid is a Claude Code plugin. It lets Claude Opus act as the leader of your Antigravity models: Hydrogen, Neon, Carbon and the rest. Claude writes the plan and reviews the work, and Antigravity does the implementation on its own quota.

## Status

| Phase | What it adds | Status |
| --- | --- | --- |
| 1. Foundation and quota | Quota in the status line, at session start and in `/qaid:usage`; `/qaid:doctor` | **Released** |
| 2. Skill sharing | Antigravity reads Claude's installed skills in place, without copies | Next |
| 3. Dispatch engine | `qaid dispatch`: send a task to the right Antigravity model, with checks and an Antigravity review | Planned |
| 4. Master workflow | Claude plans, routes every task, reviews, and falls back to Claude subagents when quota runs out | Planned |
| 5. Hardening | Windows pass, update checks, the remaining fixes | Planned |

Details are in [the roadmap](docs/superpowers/plans/2026-11-28-qaid-roadmap.md).

## What works today

- **Quota at a glance**: the five-hour and weekly limits for each Antigravity model group, shown in the status line, when a session starts, and in `/qaid:usage`. Reading it costs no tokens.
- **A setup check**: `/qaid:doctor` finds Antigravity as a CLI, desktop app or editor extension, and installs or updates the CLI when you agree.

## Install

Requires Claude Code and Node.js 20 or newer.

```text
/plugin marketplace add C3ZIZ/qaid
/plugin install qaid@qaid
```

Start a new session, then run `/qaid:doctor` and `/qaid:statusline`.

## Updates

Each release is a GitHub Release named after its time in Riyadh, for example `26.11.28.19.39`. Turn on auto-update for the `qaid` marketplace in `/plugin`, or run `/plugin marketplace update qaid` followed by `/plugin update qaid@qaid`.

## Privacy

Qaid sends nothing anywhere. It runs your local `agy` to read quota and keeps its files in `~/.claude/qaid/`.

## License

MIT
