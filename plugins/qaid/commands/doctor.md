---
description: Check the Qaid and Antigravity setup, and fix what is missing
allowed-tools: Bash(node:*)
---

Run this with the Bash tool:

node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/qaid/bin/qaid.mjs" doctor

In PowerShell, run instead: node "$env:USERPROFILE\.claude\qaid\bin\qaid.mjs" doctor

Show the output to the user inside a code block. Then handle each item marked ✗, one at a time:

- **Antigravity CLI not found:** ask the user whether to run the official Antigravity installer, and show the installer command from `qaid install-agy` (run it without `--yes` first; it only prints the command). Run `qaid install-agy --yes` only after the user agrees.
- **agy version too old:** ask the user, then run `qaid update-agy`.
- **Quota could not be read** (usually not signed in): tell the user to run `agy` once in their own terminal and finish the browser sign-in. You cannot do this for them.
- **Status line not installed** (marked !): offer `/qaid:statusline`.

After any fix, run doctor again and show the new result.
