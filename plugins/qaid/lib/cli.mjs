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
import { dispatch, fix, accept, discard, preflight, routeOnly, collect, routingInputs } from './dispatch.mjs';
import { planTable, formatPlanTable } from './plan-table.mjs';
import { readLedger, ledgerSummary } from './ledger.mjs';
import { authKind, autoChecks, setAutoChecks, availableModes } from './access.mjs';

const HELP = `qaid (قائد): lead Antigravity models from Claude Code

Usage:
  qaid access [--json]                Show the Antigravity sign-in and which run modes it allows
  qaid access auto-checks on|off      Let Qaid run agy on its own for quota, models and the skill check
  qaid usage [--refresh] [--json]     Show Antigravity quota
  qaid refresh                        Read quota now and save it
  qaid statusline [install|uninstall] Print, install or remove the status line
  qaid doctor [--json]                Check the setup and say how to fix problems
  qaid install-agy [--yes]            Install the Antigravity CLI (asks first)
  qaid update-agy                     Update the Antigravity CLI
  qaid sync [--dry-run] [--json]      Share Claude's skills with Antigravity and clean up old copies
  qaid undo                           Reverse everything qaid sync changed
  Run modes (--mode), chosen by the user for each run:
    api      Qaid runs Antigravity, only with a Gemini API key or a Google Cloud sign-in
    handoff  Qaid prepares each task; the user runs it in Antigravity; Qaid checks the result
    full     Qaid runs Antigravity under any sign-in, at the user's own risk
  qaid preflight [--mode <m>]         Check that tasks can be dispatched (JSON)
  qaid route --task <file> [--mode <m>]          Show the model a task would get (JSON)
  qaid plan-table --tasks <file> [--mode <m>]    Show the routing table for a list of tasks
  qaid dispatch --mode <m> --task <file> --brief <file> [--repo <dir>]   Run or hand off a task (JSON)
  qaid collect --id <id> [--repo <dir>]                       Check a handed-off task after the user ran it (JSON)
  qaid fix --mode <m> --id <id> --notes <file> [--repo <dir>] Send Claude's review notes to the task (JSON)
  qaid accept --id <id> --message <file> [--repo <dir>]       Squash the task into one commit (JSON)
  qaid discard --id <id> [--repo <dir>]                       Remove the task's worktree and branch (JSON)
  qaid hook session-start             Run by Claude Code when a session starts
  qaid version                        Print the plugin version`;

export const out = (text) => process.stdout.write(`${text}\n`);
export const err = (text) => process.stderr.write(`${text}\n`);

const OFF_NOTE = 'Automatic checks are off, so Qaid did not run agy. To see your quota, type /usage in Antigravity yourself. The figures below are from the last reading, if any.\n';

const ALIASES = { '--help': 'help', '-h': 'help', '--version': 'version' };

export const COMMANDS = {
  async access({ args, flags, env }) {
    if (args[0] === 'auto-checks') {
      if (!['on', 'off'].includes(args[1])) { err('Use: qaid access auto-checks on|off'); return 64; }
      setAutoChecks(env, args[1] === 'on');
      out(args[1] === 'on'
        ? 'Automatic checks are on: Qaid runs agy on its own to read quota, the model list and the skills Antigravity loads.'
        : 'Automatic checks are off: Qaid never runs agy on its own.');
      return 0;
    }
    const info = { auth: authKind(env), autoChecks: autoChecks(env), modes: availableModes(env) };
    if (flags.has('--json')) out(JSON.stringify(info));
    else {
      const sign = { 'api-key': 'a Gemini API key', cloud: 'a Google Cloud sign-in', account: 'a personal Google sign-in' }[info.auth];
      out([
        `Antigravity is connected with ${sign}.`,
        `Run modes: ${info.modes.join(', ')}.`,
        `Automatic checks: ${info.autoChecks ? 'on' : 'off'}.`,
      ].join('\n'));
    }
    return 0;
  },

  async usage({ flags, env }) {
    const refresh = flags.has('--refresh') && autoChecks(env);
    const cache = refresh ? await refreshQuota({ env }) : loadQuota(stateDir(env));
    if (flags.has('--refresh') && !refresh && !flags.has('--json')) out(OFF_NOTE);
    if (flags.has('--json')) out(JSON.stringify(cache, null, 2));
    else {
      const extra = ledgerSummary(readLedger(stateDir(env)));
      out(extra.length ? `${usageReport(cache)}\n\n${extra.join('\n')}` : usageReport(cache));
    }
    return 0;
  },

  async refresh({ env }) {
    if (!autoChecks(env)) return 0;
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

  async preflight({ argv, env }) {
    const r = await preflight({ env, mode: option(argv, '--mode', null) });
    out(JSON.stringify(r, null, 2));
    return r.ok ? 0 : 1;
  },

  async 'plan-table'({ argv, flags, env }) {
    const tasks = JSON.parse(fs.readFileSync(option(argv, '--tasks'), 'utf8'));
    if (!Array.isArray(tasks) || tasks.some((x) => typeof x?.id !== 'string')) throw new Error('the tasks file must hold an array of tasks, each with an id');
    const dir = stateDir(env);
    const { routing, quota, models } = await routingInputs({ env, mode: option(argv, '--mode', null) });
    const table = planTable({ tasks, routing, models, quota, ledger: readLedger(dir) });
    out(flags.has('--json') ? JSON.stringify({ ...table, projected: Object.fromEntries(table.projected) }, null, 2) : formatPlanTable(table, quota));
    return 0;
  },

  async route({ argv, env }) {
    const task = JSON.parse(fs.readFileSync(option(argv, '--task'), 'utf8'));
    const { quota, models } = await routingInputs({ env, mode: option(argv, '--mode', null) });
    out(JSON.stringify(routeOnly({ env, task, quota, models }), null, 2));
    return 0;
  },

  async dispatch({ argv, env }) {
    const task = JSON.parse(fs.readFileSync(option(argv, '--task'), 'utf8'));
    const brief = fs.readFileSync(option(argv, '--brief'), 'utf8');
    const r = await dispatch({ env, repo: option(argv, '--repo', process.cwd()), task, brief, mode: option(argv, '--mode', null) });
    out(JSON.stringify(r, null, 2));
    return r.status === 'failed' ? 1 : 0;
  },

  async fix({ argv, env }) {
    const r = await fix({ env, repo: option(argv, '--repo', process.cwd()), id: option(argv, '--id'), notes: fs.readFileSync(option(argv, '--notes'), 'utf8'), mode: option(argv, '--mode', null) });
    out(JSON.stringify(r, null, 2));
    return 0;
  },

  async collect({ argv, env }) {
    const r = await collect({ env, repo: option(argv, '--repo', process.cwd()), id: option(argv, '--id') });
    out(JSON.stringify(r, null, 2));
    return 0;
  },

  async accept({ argv, env }) {
    out(JSON.stringify(accept({ env, repo: option(argv, '--repo', process.cwd()), id: option(argv, '--id'), message: fs.readFileSync(option(argv, '--message'), 'utf8').trim() }), null, 2));
    return 0;
  },

  async discard({ argv, env }) {
    out(JSON.stringify(discard({ env, repo: option(argv, '--repo', process.cwd()), id: option(argv, '--id') }), null, 2));
    return 0;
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

// Task commands always print one JSON object, because Claude reads it, even when they fail.
for (const name of ['dispatch', 'fix', 'collect', 'accept', 'discard']) {
  const run = COMMANDS[name];
  COMMANDS[name] = async (ctx) => {
    try { return await run(ctx); }
    catch (e) {
      const i = ctx.argv.indexOf('--id');
      out(JSON.stringify({ status: 'failed', error: e.message, id: i >= 0 ? ctx.argv[i + 1] : null }, null, 2));
      return 1;
    }
  };
}

/** The value after a --flag, or the fallback; a missing required value is an error. */
function option(argv, name, fallback) {
  const i = argv.indexOf(name);
  if (i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--')) return argv[i + 1];
  if (fallback !== undefined) return fallback;
  throw new Error(`${name} <value> is required`);
}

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
    return await handler({ args, flags, env, argv: rest });
  } catch (e) {
    err(`qaid ${name}: ${e.message}. Run /qaid:doctor for help.`);
    return 1;
  }
}
