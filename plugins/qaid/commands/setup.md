---
description: Set up Qaid - check Antigravity, share Claude's skills with it, and add the quota status line
allowed-tools: Bash(node:*)
---

Before anything else, run `node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/qaid/bin/qaid.mjs" access` and tell the user plainly, in a few lines:

- Google's Antigravity terms (Section 6) and FAQ do not allow a third-party agent such as Claude Code to drive `agy` under a personal Google sign-in (Free, Pro or Ultra).
- Qaid has three run modes, and asks which one at the start of every plan run: **api** (Qaid runs Antigravity with a Gemini API key or Google Cloud sign-in; within the terms), **handoff** (Claude prepares and reviews, the user runs Antigravity; within the terms), and **full** (Qaid runs Antigravity under a personal sign-in, at the user's own risk).
- To use api mode: set `"modelProvider": "gemini"` in ~/.gemini/antigravity-cli/settings.json and export GEMINI_API_KEY.

Then set up Qaid in five steps. Use the Bash tool for each command. In PowerShell, use "$env:USERPROFILE\.claude\qaid\bin\qaid.mjs" in place of the path below.

1. Run `node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/qaid/bin/qaid.mjs" doctor` and handle every item marked ✗, as /qaid:doctor describes. Stop if the Antigravity CLI is still missing or signed out.
2. Run `node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/qaid/bin/qaid.mjs" sync --dry-run` and show the output in a code block. If it would move copies or disable plugins, ask the user whether to go ahead. Explain that the copies go into a backup in ~/.claude/qaid/backups, and that `qaid undo` puts everything back.
3. After the user agrees, or when there is nothing to clean up, run `node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/qaid/bin/qaid.mjs" sync` and show the output. If it reports ✗ or !, explain each line in plain words.
4. Ask whether Qaid may run `agy` on its own to read quota, the model list and the skills Antigravity loads. These cost no tokens, but under a personal sign-in they are the same kind of use Google's terms do not allow. They are off unless the user says yes. On yes, run `... qaid.mjs" access auto-checks on`.
5. Offer /qaid:statusline if doctor said the status line is not installed. With automatic checks off, it shows "AG checks off" instead of quota.

Finish with one sentence: Antigravity now reads Claude's skills in place, and new or updated Claude plugins are picked up at the start of every session.
