# Qaid, Phase 4: master workflow — plan and record

**Goal:** Claude leads a whole plan through Qaid. It routes every task, shows the routing table, briefs, dispatches, reviews (Gate 2), sends fixes back, falls back to Claude subagents, and merges. It also sees typical costs, first-pass review rates and model retirements.

**Spec:** [docs/superpowers/specs/2026-11-28-qaid-design.md](../specs/2026-11-28-qaid-design.md), sections 9 (steps 1–3 and 7–9) and 10.

This phase was short enough that its tasks were run straight from this list, test first. The skills followed superpowers:writing-skills: baseline scenarios first, then the skill, then the same scenario with the skill.

## Tasks

1. **Routing table:** `lib/plan-table.mjs` and `qaid plan-table --tasks <file> [--json]`. Each task row shows the model, the estimate (`~?` until there are 3 ledger records) and the group, followed by the reviewer, quota now, and the projected 5-hour quota after the run. Tests: `tests/plan-table.test.mjs`.
2. **Ledger in `/qaid:usage`:** `ledgerSummary` in `lib/ledger.mjs` lists recent tasks, the median cost per model and size, and first-pass review rates. Tests: `tests/plan-table.test.mjs`.
3. **Retirement warning:** `retiringSoon` in `lib/router.mjs`. The session-start line adds "Retiring soon: <model> retires on <date>" within 7 days of a date in the routing table. Tests: `tests/plan-table.test.mjs`.
4. **Skill `antigravity-driven-development`:** the leader workflow. It covers preflight, the exact task-file format, the routing table, briefs, parallel dispatch, Gate 2 depth by risk, fix and fallback rules, accept and merge, and the summary. Its red flags come from the baseline.
5. **Skill `writing-antigravity-briefs`:** a fixed eight-section recipe, ending before the report, because Qaid appends the structured report itself. It also covers the fix-note format, with one example.
6. **Skill guards:** `tests/skills.test.mjs` checks the frontmatter rules, and that every `qaid` command the skills mention exists.

## Skill test record (2026-11-28, Sonnet, one run per scenario)

**Baseline without the skills.** In a pressured scenario ("merge within the hour"), the agent:
- used the wrong task values (`size: "small"`, `kind: "refactor"`), so tasks would be misrouted;
- left out `checks` and `allow`, then scope-checked and re-ran the tests by hand for every task;
- showed no routing table before dispatching;
- did small fallback tasks and one-line fixes itself;
- was unsure whether `accept` takes uncommitted edits;
- made up a commit trailer.

Its brief was thorough, but it invented report headings that clash with Qaid's structured report.

**With the skills.** The same scenario gave:
- correct task files with `checks` and `allow`;
- the routing table shown first, with the agent's own choices flagged;
- the one-line bug sent back through `qaid fix`;
- the fallback task handed to a Sonnet subagent;
- review depth set by risk, never skipped;
- commit messages in the repository's convention;
- the eight-section brief, ending before the report.

**Refactor.** The agent was unsure where a fallback task's work lives, so the fallback row now says the result keeps its worktree and branch.

**Ruling:** one run per scenario instead of the five or more that writing-skills suggests for wording micro-tests. The baseline failures were clear-cut, and every one of them was fixed in the green run. Cost if wrong: a wording the skill leaves open shows up in real use and needs a refactor pass.
