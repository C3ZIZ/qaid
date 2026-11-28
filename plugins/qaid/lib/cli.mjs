import fs from 'node:fs';
import path from 'node:path';
import { stateDir, pluginRoot } from './platform.mjs';
import { readJson, tryLock, unlock } from './state.mjs';
import { loadQuota } from './quota.mjs';
import { refreshQuota, loadConfig, withRefreshLock } from './refresh.mjs';
import { usageReport } from './format.mjs';
import { sessionStart } from './hook.mjs';
import { renderStatusline, installStatusline, uninstallStatusline, shouldRefresh } from './statusline.mjs';
import { runDoctor, formatDoctor } from './doctor.mjs';
import { resolveAgy, installerCommand } from './locate.mjs';
import { runCommand } from './proc.mjs';
import { runSync, runUndo, formatSync } from './sync.mjs';
import { guardDecision } from './guard.mjs';

const HELP = `qaid (قائد): lead Antigravity models from Claude Code

Usage:
  qaid usage [--refresh] [--json]     Show Antigravity quota
  qaid refresh                        Read quota now and save it
  qaid statusline [install|uninstall] Print, install or remove the status line
  qaid doctor [--json]                Check the setup and say how to fix problems
  qaid install-agy [--yes]            Install the Antigravity CLI (asks first)
  qaid update-agy                     Update the Antigravity CLI
  qaid sync [--dry-run] [--json]      Share Claude's skills with Antigravity and clean up old copies
  qaid undo                           Reverse everything qaid sync changed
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
    await withRefreshLock(env, async () => {
      // Another refresh may have finished while this one waited to start.
      if (!shouldRefresh(loadQuota(stateDir(env)))) return;
      await refreshQuota({ env });
    });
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
    let line;
    try { line = await renderStatusline({ env, stdinText }); } catch { line = 'AG ?'; }
    // Write synchronously and exit at once: a killed user command must not keep us alive.
    fs.writeSync(1, `${line}\n`);
    process.exit(0);
  },

  async doctor({ flags, env }) {
    const report = await runDoctor({ env });
    out(flags.has('--json') ? JSON.stringify(report, null, 2) : formatDoctor(report));
    return report.ok ? 0 : 1;
  },

  async 'install-agy'({ flags, env }) {
    const existing = resolveAgy({ env, config: loadConfig(env) });
    if (existing) {
      out(`The Antigravity CLI is already installed: ${existing.command.join(' ')}`);
      return 0;
    }
    const installer = installerCommand(process.platform);
    if (!flags.has('--yes')) {
      out(`This runs the official Antigravity installer:\n  ${installer.display}\nRun again with --yes to continue.`);
      return 3;
    }
    const r = await runCommand(installer.command, [], { timeoutMs: 10 * 60_000, env });
    if (r.stdout.trim()) out(r.stdout.trim());
    if (r.stderr.trim()) err(r.stderr.trim());
    if (r.code !== 0) {
      err('The installer failed. Run /qaid:doctor for details.');
      return 1;
    }
    const after = resolveAgy({ env, config: loadConfig(env) });
    out(after
      ? `Installed: ${after.command[0]}. Next, run agy once in a terminal to sign in.`
      : 'The installer finished, but agy is not in the usual places yet. Open a new terminal, then run /qaid:doctor.');
    return after ? 0 : 1;
  },

  async guard({ env }) {
    let input = null;
    try { input = JSON.parse(fs.readFileSync(0, 'utf8')); } catch { /* not a hook payload */ }
    const decision = input ? guardDecision(input, env) : null;
    if (decision) out(JSON.stringify(decision));
    return 0;
  },

  async sync({ flags, env }) {
    const report = await runSync({ env, dryRun: flags.has('--dry-run'), verify: !flags.has('--no-verify') });
    out(flags.has('--json') ? JSON.stringify(report, null, 2) : formatSync(report));
    return report.failures.length || report.verification?.ok === false ? 1 : 0;
  },

  async undo({ env }) {
    const { lines, failures } = await runUndo({ env });
    out(lines.length ? lines.join('\n') : 'Nothing to undo.');
    for (const f of failures) err(`! ${f}`);
    return failures.length ? 1 : 0;
  },

  async 'update-agy'({ env }) {
    const agy = resolveAgy({ env, config: loadConfig(env) });
    if (!agy) {
      err('The Antigravity CLI is not installed. Run: qaid install-agy');
      return 1;
    }
    const r = await runCommand(agy.command, ['update'], { timeoutMs: 5 * 60_000, env });
    if (r.stdout.trim()) out(r.stdout.trim());
    if (r.stderr.trim()) err(r.stderr.trim());
    return r.code === 0 ? 0 : 1;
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
  try {
    return await handler({ args, flags, env });
  } catch (e) {
    err(`qaid ${name}: ${e.message}. Run /qaid:doctor for help.`);
    return 1;
  }
}
