---
description: Share Claude's skills with Antigravity again and check what Antigravity sees
allowed-tools: Bash(node:*)
---

Run this with the Bash tool:

node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/qaid/bin/qaid.mjs" sync

In PowerShell, use "$env:USERPROFILE\.claude\qaid\bin\qaid.mjs" in place of the path above.

Show the output in a code block. Explain each line marked ✗ or ! in one plain sentence.
