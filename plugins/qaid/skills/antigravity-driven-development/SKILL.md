---
name: antigravity-driven-development
description: Use when executing an implementation plan or a batch of coding tasks and the Qaid plugin is installed. Use it instead of subagent-driven-development or executing-plans
---

# Antigravity-Driven Development

You are the leader. Antigravity models implement each task through `qaid`. You route, brief, review and merge. **You never implement a plan task yourself**: every task goes to Antigravity, and when Antigravity cannot take it, to a Claude subagent.

`Q` below means `node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/qaid/bin/qaid.mjs"`. Keep task, brief and notes files in your scratchpad, and pass their full paths. While tasks run, do not install, build or test in the main checkout: new files there fail the tasks' Gate 0.

## 1. Preflight

Run `$Q preflight`. If `ok` is false, tell the user each problem in one line. Then run the plan with superpowers:subagent-driven-development, using Sonnet implementers, and stop following this skill.

## 2. Task files

Write one task file per plan task, and `tasks.json` holding all of them as an array. Use exactly these fields:

```json
{"id": "config-loader", "title": "Add config loader", "size": "S", "risk": "low", "kind": "feature",
 "checks": ["npm ci", "npm test"], "allow": ["src/config.js", "tests/config.test.js"]}
```

| Field | Values |
| --- | --- |
| `id` | lowercase letters, digits and dashes, at most 40; new for each plan |
| `size` | `S`, `M` or `L` |
| `risk` | `low`, `med` or `high` |
| `kind` | `feature`, `tests`, `docs`, `mechanical`, `debug` or `refactor` |
| `checks` | commands that pass in a fresh checkout, including setup such as `npm ci` |
| `allow` | globs of the files the task may change |
| `model` | optional: overrides the routed model. Tell the user why |

## 3. Routing table

Run `$Q plan-table --tasks <full path of tasks.json>` and show its output to the user in a code block. Then continue without waiting.

## 4. Briefs

**REQUIRED SUB-SKILL:** use qaid:writing-antigravity-briefs for every brief and every set of fix notes.

## 5. Dispatch

Run `$Q dispatch --task <file> --brief <file> --repo <repo>` as a background Bash command.
- Dispatch tasks whose `allow` lists do not overlap in parallel.
- Dispatch a dependent task only after its dependency is accepted and merged.
- Wait for the notifications instead of polling.

## 6. Gate 2: your review of each result

The result's `base` and `worktree` give you the diff: `git -C <worktree> diff <base>`. `gate0.checks` holds the check output, and `review` holds the Antigravity reviewer's verdict.

| Result | What you do |
| --- | --- |
| `ready`, risk `low`, no `notes` | Read `review`, `git -C <worktree> diff --stat <base>`, and the diff of the main files |
| `ready`, risk `med` or `high`, or any `notes` or review issues | Read the full diff. For `high` risk, also run a reviewer subagent with superpowers:requesting-code-review, with BASE = `base` and HEAD = `git -C <worktree> rev-parse HEAD` |
| You find problems | Write fix notes and run `$Q fix --id <id> --notes <file> --repo <repo>`, then review the new result. After two of your fix rounds, hand the task to a subagent as in the next row |
| `needs-claude` or `fallback` | Give a Claude Sonnet subagent the brief, the result's `notes` and `gate0.problems`, and the result's `worktree`. When it finishes, run the task's `checks` in that worktree and compare `git -C <worktree> diff --stat <base>` with `allow` before accepting |
| `failed` | Read `error`. Fix the task file or the repository state and dispatch again. Otherwise run `$Q discard` and do the task as a normal subagent-driven task on the plan's branch |

## 7. Accept and merge, one task at a time

1. Write a commit message in the repository's own convention (its CLAUDE.md or git guide). Run `$Q accept --id <id> --message <file> --repo <repo>`. Accept squashes everything in the worktree, committed or not, into one commit on `qaid/<id>`.
2. Merge `qaid/<id>` into the plan's branch right away, in dependency order. Resolve small conflicts yourself. For a large conflict, run `git merge --abort` and dispatch a new task, with a new id and the conflict described in its brief.
3. After the last merge, run the full test suite. Then review the whole change against the plan, using superpowers:requesting-code-review.

## 8. Summary

For each task, report the model, review rounds, how deeply you reviewed it, any fallback, and the quota spent: the result's `quota.before` against `quota.after`. Add `$Q usage`.

## Red flags

| Thought | Do this instead |
| --- | --- |
| "This task is small, I'll do it myself" | Dispatch it. `$Q usage` shows how little Hydrogen spends on mechanical tasks |
| "I'll fix this one line in the worktree myself" | Send it with `$Q fix`. Your edits cost Claude tokens and skip the gates |
| "I'll re-run the tests for every task" | For Antigravity results, Gate 0's output is the evidence. Run the checks yourself only for subagent work, for `high` risk, and after merging |
| "Time is short, I'll skip the review" | Every task gets Gate 2. Risk sets how deep you go, never whether you look |
