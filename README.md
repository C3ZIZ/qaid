# Qaid (قائد)

Claude plans and reviews; Antigravity models implement.

Qaid is a Claude Code plugin. It lets Claude Opus act as the leader of your Antigravity models: Hydrogen, Neon, Carbon and the rest. Claude writes the plan and reviews the work, and Antigravity does the implementation on its own quota.

> **Status: phase 1 of 5.** This version shows your Antigravity quota everywhere and checks your setup. Dispatching work to Antigravity arrives in phase 3. See [the roadmap](docs/superpowers/plans/2026-11-28-qaid-roadmap.md).

## What phase 1 gives you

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
