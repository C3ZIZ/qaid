---
name: writing-antigravity-briefs
description: Use when writing the brief or the fix notes for a task sent to an Antigravity model with qaid dispatch or qaid fix
---

# Writing Antigravity Briefs

The brief is the agent's whole world. It has not seen this conversation and cannot ask you questions. Write every brief with these sections, in this order:

1. **`# <title> (<task id>)`** and one sentence stating the goal.
2. **Context.** Give the plan file's path relative to the repository root; the plan is in the worktree. Write out every decision made in this conversation that the plan does not state, as plain rules. Never write "per the design".
3. **Files.** List what the agent may change, matching the task file's `allow`, and what it must not change.
4. **Required behaviour.** A numbered list in which each item is testable and every open choice is already decided.
5. **Checks.** The exact commands, matching the task file's `checks`, including setup such as `npm ci`. For code, require tests first: a failing test, then the change.
6. **Skills.** Name the skills to use, such as test-driven-development or systematic-debugging. Antigravity has the user's skills under the same names.
7. **Out of scope.** What not to touch or change.
8. **When unsure.** Choose the option that changes existing behaviour least, and list it as a concern.

End the brief after section 8. Qaid appends its working rules and the required structured report (status, summary, files_changed, tests_run, concerns). In handoff mode it appends only the working rules: the user runs Antigravity, and `qaid collect` returns no report.

Never put secret values in a brief or in fix notes: no keys, tokens or `.env` contents. Name the variable instead, for example "uses `API_TOKEN` from the environment".

## Fix notes

For `qaid fix`, write one line per finding: `path:line - what is wrong - the exact change required`.

## Example

```markdown
# Retry with backoff in the HTTP client (http-retry)

Replace the fixed 3-try loop in `request(opts)` with exponential backoff and jitter.

## Context
Plan: docs/plans/feature.md, task 2. Decisions not in the plan:
- At most 5 attempts in total. Delay is random in [0, min(10000, 200 * 2^n)] ms.
- Retry only 429, 502, 503, 504 and network errors. Never retry an aborted request.
- Honour Retry-After (seconds or HTTP date) instead of the computed delay.
- Never retry POST unless the request has a non-empty Idempotency-Key header.

## Files
May change: src/http.js, tests/http.test.js. Must not change: package.json, lockfiles.

## Required behaviour
1. A GET that gets 503 four times, then 200, returns the 200 after exactly 5 calls.
2. 400, 404 and 500 are returned after exactly 1 call.
3. A POST without Idempotency-Key gets exactly 1 call, even on 503.

## Checks
`npm ci`, then `npm test` passes. Write the failing tests first, using vitest fake timers.

## Skills
test-driven-development, systematic-debugging.

## Out of scope
Exports, options and logging of request(opts).

## When unsure
Keep request(opts)'s current return value and errors, and list the choice as a concern.
```
