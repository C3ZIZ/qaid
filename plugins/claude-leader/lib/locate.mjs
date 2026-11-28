import fs from 'node:fs';
import path from 'node:path';
import { homeDir } from './platform.mjs';
import { runCommand } from './proc.mjs';

export const MIN_AGY_VERSION = '1.5.19';

/** Places agy may live, in the order the spec gives (section 6). */
export function agyCandidates({ env = process.env, platform = process.platform, home = homeDir(env) } = {}) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const exe = platform === 'win32' ? 'agy.exe' : 'agy';
  const sep = platform === 'win32' ? ';' : ':';
  const out = [];
  for (const dir of String(env.PATH ?? env.Path ?? '').split(sep)) {
    if (dir) out.push({ path: p.join(dir, exe), source: 'PATH' });
  }
  out.push({ path: p.join(home, '.local', 'bin', exe), source: 'installer' });
  out.push({ path: p.join(home, '.gemini', 'bin', exe), source: 'ide-extension' });
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA || p.join(home, 'AppData', 'Local');
    out.push({ path: p.join(local, 'agy', 'bin', exe), source: 'installer' });
  }
  return out;
}

/** The agy to run, as a command array, or null when none is installed. */
export function resolveAgy({ env = process.env, platform = process.platform, home = homeDir(env), config = {}, exists = fs.existsSync } = {}) {
  if (env.CLAUDE_LEADER_AGY_CMD) {
    try {
      const cmd = JSON.parse(env.CLAUDE_LEADER_AGY_CMD);
      if (Array.isArray(cmd) && cmd.length) return { command: cmd.map(String), source: 'env' };
    } catch { /* ignore a malformed override */ }
  }
  if (Array.isArray(config.agyCommand) && config.agyCommand.length) return { command: config.agyCommand.map(String), source: 'config' };
  if (typeof config.agyPath === 'string' && exists(config.agyPath)) return { command: [config.agyPath], source: 'config' };
  for (const candidate of agyCandidates({ env, platform, home })) {
    if (exists(candidate.path)) return { command: [candidate.path], source: candidate.source };
  }
  return null;
}

export function compareVersions(a, b) {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

export async function agyVersion(agy, { env } = {}) {
  const r = await runCommand(agy.command, ['--version'], { timeoutMs: 15_000, env });
  const m = /(\d+\.\d+\.\d+)/.exec(r.stdout);
  return r.code === 0 && m ? m[1] : null;
}

/** The official installer (getting-started docs, 2026-11-28). Run only after the user agrees. */
export function installerCommand(platform = process.platform) {
  if (platform === 'win32') {
    const display = 'irm https://antigravity.google/cli/install.ps1 | iex';
    return { command: ['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', display], display };
  }
  const display = 'curl -fsSL https://antigravity.google/cli/install.sh | bash';
  return { command: ['bash', '-c', display], display };
}
