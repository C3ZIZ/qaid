# Qaid (قائد)

Claude plans and reviews; Antigravity models implement.

Qaid is a Claude Code plugin. It lets Claude Opus act as the leader of your Antigravity models: Hydrogen, Neon, Carbon and the rest. Claude writes the plan and reviews the work, and Antigravity does the implementation on its own quota.

> [!WARNING]
> **Read this before you install. Your Google account could be suspended.**
>
> Google's Antigravity terms (Section 6) and its FAQ do not allow a third-party coding agent such as Claude Code to drive the `agy` CLI while you are signed in with a personal Google account (Free, Pro or Ultra plans). Google's FAQ says headless `agy -p` is meant for your own scripts and CI, and that wrapping it inside third-party agents is not supported on consumer plans. Accounts have been suspended for this, and the suspension can also cut off Gemini CLI.
>
> Qaid does exactly that kind of wrapping: it reads quota and dispatches tasks through `agy` from Claude Code. So:
>
> - **Do not use Qaid with a personal Google login.** Use it only with a Gemini API key from Google AI Studio or a Gemini Enterprise login, which Google recommends for third-party agents, or keep it to experiments on an account you can afford to lose.
> - With an API key, the quota display does not work (`agy` exposes quota only to signed-in accounts), but dispatch does, and costs are billed to your API key.
> - To stop using it: run `/qaid:undo`, then `/plugin uninstall qaid@qaid`.
>
> Sources: [Antigravity Terms](https://antigravity.google/terms), [Antigravity FAQ](https://antigravity.google/docs/faq). Qaid is an independent project, not made or endorsed by Google or Anthropic. You use it at your own risk.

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

- **Quota at a glance**: the five-hour and weekly limits for each Antigravity model group, shown in the status line, when a session starts, and in `/qaid:usage`. Reading it costs no tokens.
- **Skill sharing**: Antigravity reads every skill you install in Claude Code, from Claude's own folders, with no copies. `/qaid:setup` turns it on, after asking, backs up the old copies Antigravity made and turns them off, then checks what Antigravity sees. `/qaid:undo` reverses it. New and updated Claude plugins are picked up at the start of every session.
- **Claude leads, Antigravity implements:** ask Claude to execute a plan. The `antigravity-driven-development` skill:
  - writes a task file and brief for each task;
  - shows a routing table with each task's model, estimated cost and the quota left after the run;
  - dispatches independent tasks in parallel;
  - reviews every result itself, more deeply for riskier tasks;
  - sends fixes back, hands tasks to Claude subagents when quota runs out, and merges.

  `/qaid:usage` also shows recent tasks, the typical cost per model and first-pass review rates.
- **Task dispatch** (used by Claude through the skill):
  - `qaid dispatch --task task.json --brief brief.md` picks the model for the task's size and risk, keeps within your quota reserves, and runs it in its own git worktree under `~/.qaid/worktrees`.
  - It runs your project's checks, then an Antigravity review, and allows up to two fix rounds. It moves to another model when quota runs out, and tells Claude to use its own subagent when nothing is left.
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

Qaid sends nothing anywhere itself. It runs your local `agy`, which talks to Google under your Antigravity sign-in or API key (see the warning above), and keeps its files in `~/.claude/qaid/`.

## License

MIT
