---
description: Set up Qaid - check Antigravity, share Claude's skills with it, and add the quota status line
allowed-tools: Bash(node:*)
---

Before anything else, tell the user plainly: Google's Antigravity terms (Section 6) and FAQ do not allow a third-party agent such as Claude Code to drive `agy` under a personal Google login (Free, Pro or Ultra). Accounts have been suspended for it. Qaid is safe to use only with a Gemini API key or a Gemini Enterprise login. Ask whether they want to continue, and stop if they do not.

Then set up Qaid in four steps. Use the Bash tool for each command. In PowerShell, use "$env:USERPROFILE\.claude\qaid\bin\qaid.mjs" in place of the path below.

1. Run `node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/qaid/bin/qaid.mjs" doctor` and handle every item marked ✗, as /qaid:doctor describes. Stop if the Antigravity CLI is still missing or signed out.
2. Run `node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/qaid/bin/qaid.mjs" sync --dry-run` and show the output in a code block. If it would move copies or disable plugins, ask the user whether to go ahead. Explain that the copies go into a backup in ~/.claude/qaid/backups, and that `qaid undo` puts everything back.
3. After the user agrees, or when there is nothing to clean up, run `node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/qaid/bin/qaid.mjs" sync` and show the output. If it reports ✗ or !, explain each line in plain words.
4. Offer /qaid:statusline if doctor said the status line is not installed.

Finish with one sentence: Antigravity now reads Claude's skills in place, and new or updated Claude plugins are picked up at the start of every session.
