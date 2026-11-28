---
description: Add Antigravity quota to the Claude Code status line (or remove it with "remove")
allowed-tools: Bash(node:*)
argument-hint: "[remove]"
---

If the arguments say remove or uninstall, run this with the Bash tool:

node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/qaid/bin/qaid.mjs" statusline uninstall

Otherwise run:

node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/qaid/bin/qaid.mjs" statusline install

In PowerShell, use "$env:USERPROFILE\.claude\qaid\bin\qaid.mjs" in place of the path above.

Tell the user the result in one sentence. When it installed, add that the status line updates on the next message, and that their settings were backed up in ~/.claude/qaid/backups.

Arguments: $ARGUMENTS
