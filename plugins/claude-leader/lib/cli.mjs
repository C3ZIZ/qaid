import fs from 'node:fs';
import path from 'node:path';
import { stateDir, pluginRoot } from './platform.mjs';
import { readJson, tryLock, unlock } from './state.mjs';
import { loadQuota } from './quota.mjs';
import { refreshQuota } from './refresh.mjs';
import { usageReport } from './format.mjs';
import { sessionStart } from './hook.mjs';
import { renderStatusline, installStatusline, uninstallStatusline } from './statusline.mjs';

const HELP = `qaid (قائد): Claude Leader's bridge to Antigravity

Usage:
  qaid usage [--refresh] [--json]     Show Antigravity quota
  qaid refresh                        Read quota now and save it
  qaid statusline [install|uninstall] Print, install or remove the status line
  qaid doctor [--json]                Check the setup and say how to fix problems
  qaid install-agy [--yes]            Install the Antigravity CLI (asks first)
  qaid update-agy                     Update the Antigravity CLI
  qaid hook session-start             Run by Claude Code when a session starts
  qaid version                        Print the plugin version`;

export const out = (text) => process.stdout.write(`${text}\n`);
export const err = (text) => process.stderr.write(`${text}\n`);

const ALIASES = { '--help': 'help', '-h': 'help', '--version': 'version' };

export const COMMANDS = {
  async usage({ flags, env }) {
    const cache = flags.has('--refresh') ? await refreshQuota({ env }) : loadQuota(stateDir(env));
    out(flags.has('--json') ? JSON.stringify(cache, null, 2) : usageReport(cache));
    return 0;
  },

  async refresh({ env }) {
    const lock = path.join(stateDir(env), 'refresh.lock');
    if (!tryLock(lock, 60_000)) return 0;
    try { await refreshQuota({ env }); } finally { unlock(lock); }
    return 0;
  },

  async version() {
    const manifest = readJson(path.join(pluginRoot(), '.claude-plugin', 'plugin.json'), {}) ?? {};
    out(manifest.version ?? 'unknown');
    return 0;
  },

  async help() {
    out(HELP);
    return 0;
  },

  async hook({ args, env }) {
    if (args[0] !== 'session-start') {
      err('Unknown hook. Use: qaid hook session-start');
      return 64;
    }
    out(JSON.stringify(await sessionStart({ env })));
    return 0;
  },

  async statusline({ args, env }) {
    if (args[0] === 'install' || args[0] === 'uninstall') {
      const result = (args[0] === 'install' ? installStatusline : uninstallStatusline)({ env });
      (result.ok ? out : err)(result.message);
      return result.ok ? 0 : 1;
    }
    let stdinText = '';
    try { if (!process.stdin.isTTY) stdinText = fs.readFileSync(0, 'utf8'); } catch { /* no stdin */ }
    const line = await renderStatusline({ env, stdinText });
    // Write synchronously and exit at once: a killed user command must not keep us alive.
    fs.writeSync(1, `${line}\n`);
    process.exit(0);
  },
};

export async function main(argv, env = process.env) {
  const [first = 'help', ...rest] = argv;
  const name = ALIASES[first] ?? first;
  const flags = new Set(rest.filter((a) => a.startsWith('--')));
  const args = rest.filter((a) => !a.startsWith('--'));
  const handler = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : null;
  if (!handler) {
    err(`Unknown command: ${first}\n\n${HELP}`);
    return 64;
  }
  return handler({ args, flags, env });
}
