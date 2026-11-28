---
description: Undo Qaid's skill sharing - restore the old Antigravity copies and remove Qaid's entries
allowed-tools: Bash(node:*)
---

Ask the user to confirm first: undo puts the old copies of Claude skills back into Antigravity, turns the imported Claude plugins back on in Antigravity, and stops Antigravity from reading Claude's folders.

After they confirm, run this with the Bash tool:

node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/qaid/bin/qaid.mjs" undo

In PowerShell, use "$env:USERPROFILE\.claude\qaid\bin\qaid.mjs" in place of the path above.

Show the output in a code block.
