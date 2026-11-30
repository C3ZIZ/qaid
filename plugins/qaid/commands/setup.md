---
description: Set up Qaid - check Antigravity, share Claude's skills with it, and add the quota status line
allowed-tools: Bash(node:*)
---

Before anything else, in one or two friendly sentences: Qaid works with a Gemini API key, a Gemini Enterprise login or a personal Google account; Google's Antigravity terms (https://antigravity.google/terms) are worth a quick read, and with a personal account it is at their own risk. Then carry on, unless they say they'd rather not.

Then set up Qaid in four steps. Use the Bash tool for each command. In PowerShell, use "$env:USERPROFILE\.claude\qaid\bin\qaid.mjs" in place of the path below.

1. Run `node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/qaid/bin/qaid.mjs" doctor` and handle every item marked ✗, as /qaid:doctor describes. Stop if the Antigravity CLI is still missing or signed out.
2. Run `node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/qaid/bin/qaid.mjs" sync --dry-run` and show the output in a code block. If it would move copies or disable plugins, ask the user whether to go ahead. Explain that the copies go into a backup in ~/.claude/qaid/backups, and that `qaid undo` puts everything back.
3. After the user agrees, or when there is nothing to clean up, run `node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/qaid/bin/qaid.mjs" sync` and show the output. If it reports ✗ or !, explain each line in plain words.
4. Offer /qaid:statusline if doctor said the status line is not installed.

Finish with one sentence: Antigravity now reads Claude's skills in place, and new or updated Claude plugins are picked up at the start of every session.
