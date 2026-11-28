---
description: Show Antigravity quota for each model group (5-hour and weekly) with reset times
allowed-tools: Bash(node:*)
---

Run this with the Bash tool:

node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/qaid/bin/qaid.mjs" usage --refresh

In PowerShell, run instead: node "$env:USERPROFILE\.claude\qaid\bin\qaid.mjs" usage --refresh

Show the output to the user exactly as printed, inside a code block. If any group is below 20%, add one sentence naming it and when it resets. Say nothing else.
