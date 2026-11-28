---
name: antigravity-driven-development
description: Use when executing an implementation plan or a batch of coding tasks in a session where the Qaid plugin is installed, so Antigravity models do the implementation while Claude leads and reviews
---

# Antigravity-Driven Development

You are the leader. Antigravity models implement each task through `qaid`. You route, brief, review and merge. **You never implement a plan task yourself**: every task goes to Antigravity, and when Antigravity cannot take it, to a Claude subagent.

`Q` below means `node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/qaid/bin/qaid.mjs"`. Keep every task, brief and notes file in your scratchpad, never in the repository.

## 1. Preflight

Run `$Q preflight`. If `ok` is false, tell the user each problem in one line. Then run the plan with superpowers:subagent-driven-development, using Sonnet implementers, and stop following this skill.

## 2. Task files

Write one task file per plan task, and `tasks.json` holding all of them as an array. Use exactly these fields and values:

```json
{"id": "config-loader", "title": "Add config loader", "size": "S", "risk": "low", "kind": "feature",
 "checks": ["npm test"], "allow": ["src/config.js", "tests/config.test.js"]}
```

| Field | Values |
| --- | --- |
| `id` | lowercase letters, digits and dashes, at most 40; new for each plan |
| `size` | `S`, `M` or `L` |
| `risk` | `low`, `med` or `high` |
| `kind` | `feature`, `tests`, `docs`, `mechanical`, `debug` or `refactor` |
| `checks` | the exact commands from the plan; Gate 0 runs them in the worktree |
| `allow` | globs of the files the task may change; Gate 0 rejects anything else |

## 3. Routing table

Run `$Q plan-table --tasks tasks.json` and show its output to the user in a code block. Then continue without waiting.

## 4. Briefs

**REQUIRED SUB-SKILL:** use writing-antigravity-briefs for every brief and every set of fix notes.

## 5. Dispatch

Run `$Q dispatch --task <task file> --brief <brief> --repo <repo>` as a background Bash command.
- Dispatch tasks whose `allow` lists do not overlap in parallel.
- Dispatch a dependent task after the task it depends on is accepted and merged.
- Wait for the completion notifications instead of polling.

## 6. Gate 2: your review of each result

Read the JSON result. `gate0.checks` already holds the check output, and `review` holds the Antigravity reviewer's verdict.

| Result | What you do |
| --- | --- |
| `ready`, risk `low` | Read `review`, `notes`, `git -C <worktree> diff --stat <base>`, and the diff of the main files |
| `ready`, risk `med` or `high`, or any `notes` or review issues | Read the full diff. For `high` risk, also dispatch a reviewer subagent with superpowers:requesting-code-review |
| You find problems | Write the findings as fix notes and run `$Q fix --id <id> --notes <file> --repo <repo>`, then review the new result |
| `needs-claude` | Read `notes` and `gate0.problems`. Send one more `fix`. If it still fails, hand the task to a Claude Sonnet subagent with the same brief, working in the task's worktree |
| `fallback` | Hand the task to a Claude Sonnet subagent with the same brief (superpowers:subagent-driven-development). The result still names a `worktree` and `branch`: the subagent works there, and you review and `accept` the work as usual |
| `failed` | Read `error`. Fix the task file or the repository state and dispatch again, or run `$Q discard` and fall back |

## 7. Accept and merge

1. Write a commit message in the repository's own convention (its CLAUDE.md or git guide). Run `$Q accept --id <id> --message <file> --repo <repo>`. Accept squashes everything in the worktree, committed or not, into one commit on `qaid/<id>`.
2. Merge the `qaid/<id>` branches into the plan's branch in dependency order. After the last merge, run the full test suite.

## 8. Summary

For each task, report the model, review rounds, how deeply you reviewed it, and any fallback. Add `$Q usage`.

## Red flags

| Thought | Do this instead |
| --- | --- |
| "This task is small, I'll just do it myself" | Dispatch it. A `mechanical` task on Hydrogen costs well under 1% of the 5-hour quota |
| "I'll fix this one line in the worktree myself" | Send it with `$Q fix`. Your edits cost Claude tokens and skip the gates |
| "I'll re-run the tests for every task" | Gate 0's output is the evidence. Re-run the tests only after merging, or for `high` risk |
| "Time is short, I'll skip the review" | Every task gets Gate 2. Risk sets how deep you go, never whether you look |
