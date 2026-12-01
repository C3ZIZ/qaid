# Qaid (قائد)

Claude plans and reviews; Antigravity models implement.

Qaid is a Claude Code plugin. It lets Claude Opus act as the leader of your Antigravity models: Hydrogen, Neon, Carbon and the rest. Claude writes the plan and reviews the work, and Antigravity does the implementation on its own quota.

> [!NOTE]
> **Before you start: pick a run mode.** Take a quick look at [Google's Antigravity terms](https://antigravity.google/terms) and [FAQ](https://antigravity.google/docs/faq). Qaid asks which mode to use at the start of every run:
>
> | Mode | Who runs Antigravity | Good to know |
> | --- | --- | --- |
> | **api** (recommended) | Qaid, with a [Gemini API key](https://antigravity.google/docs/install/) or a Google Cloud sign-in | The mode Google suggests for third-party tools |
> | **handoff** | You, in Antigravity; Claude prepares each task and reviews your result | Fully within the terms |
> | **full** | Qaid, under your personal Google sign-in | Everything works, quota display included. Google's terms don't permit third-party tools like this on personal plans, so it's at your own risk |
>
> Qaid never runs `agy` on its own (quota in the status line, the skill check) unless you turn that on in `/qaid:setup`. Changed your mind later? Run `/qaid:undo`, then `/plugin uninstall qaid@qaid`. Qaid is an independent project, not made or endorsed by Google or Anthropic.

## Status

| Phase | What it adds | Status |
| --- | --- | --- |
| 1. Foundation and quota | Quota in the status line, at session start and in `/qaid:usage`; `/qaid:doctor` | **Released** |
| 2. Skill sharing | Antigravity reads Claude's installed skills in place, without copies | **Released** |
| 3. Dispatch engine | `qaid dispatch`: send a task to the right Antigravity model, with checks and an Antigravity review | **Released** |
| 4. Master workflow | Claude plans, routes every task, reviews, and falls back to Claude subagents when quota runs out | **Released** |
| 5. Hardening | Windows pass, update checks, the remaining fixes | Next (to be agreed) |

Details are in [the roadmap](docs/superpowers/plans/2026-11-28-qaid-roadmap.md).

## What works today

- **Run modes**: `api`, `handoff` or `full`, asked at every run (see the box above). `qaid access` shows which ones your sign-in allows. To use `api`, set `"modelProvider": "gemini"` in `~/.gemini/antigravity-cli/settings.json` and export `GEMINI_API_KEY`.

- **Quota at a glance** (when you turn automatic checks on): the five-hour and weekly limits for each Antigravity model group, shown in the status line, when a session starts, and in `/qaid:usage`. Reading it costs no tokens. With a Gemini API key there is no account quota; `/qaid:usage` shows tokens per task instead.
- **Skill sharing**: Antigravity reads every skill you install in Claude Code, from Claude's own folders, with no copies. `/qaid:setup` turns it on, after asking, backs up the old copies Antigravity made and turns them off, then checks what Antigravity sees. `/qaid:undo` reverses it. New and updated Claude plugins are picked up at the start of every session.
- **Claude leads, Antigravity implements:** ask Claude to execute a plan. The `antigravity-driven-development` skill:
  - writes a task file and brief for each task;
  - shows a routing table with each task's model, estimated cost and the quota left after the run;
  - dispatches independent tasks in parallel;
  - reviews every result itself, more deeply for riskier tasks;
  - sends fixes back, hands tasks to Claude subagents when quota runs out, and merges.

  `/qaid:usage` also shows recent tasks, the typical cost per model and first-pass review rates.
- **Task dispatch** (used by Claude through the skill):
  - `qaid dispatch --mode <mode> --task task.json --brief brief.md` picks the model for the task's size and risk, keeps within your quota reserves, and runs it in its own git worktree under `~/.qaid/worktrees`.
  - It runs your project's checks, then an Antigravity review, and allows up to two fix rounds. It moves to another model when quota runs out, and tells Claude to use its own subagent when nothing is left.
  - In handoff mode it prepares the worktree and the brief instead, and `qaid collect` checks your result once Antigravity is done.
  - `qaid fix`, `qaid accept` and `qaid discard` finish a task after Claude's review. `accept` leaves one clean commit on the branch `qaid/<task>`.
  - While a task runs, a guard stops Antigravity from writing into `~/.claude` or `~/.agents`.
- **A setup check**: `/qaid:doctor` finds Antigravity as a CLI, desktop app or editor extension, and installs or updates the CLI when you agree.

## Install

Requires Claude Code and Node.js 20 or newer.

```text
/plugin marketplace add C3ZIZ/qaid
/plugin install qaid@qaid
```

Start a new session, then run `/qaid:setup`. It checks Antigravity, shares Claude's skills with it, and offers the quota status line.

## Updates

Each release is a GitHub Release named after its time in Riyadh, for example `26.11.28.19.39`. Turn on auto-update for the `qaid` marketplace in `/plugin`, or run `/plugin marketplace update qaid` followed by `/plugin update qaid@qaid`.

## Privacy

Qaid sends nothing anywhere itself. It runs your local `agy`, which talks to Google under your Antigravity sign-in or API key (see the sign-in modes above), and keeps its files in `~/.claude/qaid/`.

## License

MIT
