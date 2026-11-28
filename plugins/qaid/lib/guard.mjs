import fs from 'node:fs';
import path from 'node:path';
import { claudeConfigDir, homeDir, stateDir } from './platform.mjs';
import { writeJsonAtomic } from './state.mjs';
import { launcherCommand } from './launcher.mjs';
import { geminiDir } from './agy-config.mjs';

export const guardDir = (env = process.env) => path.join(geminiDir(env), 'config', 'plugins', 'qaid-guard');

const READ_ONLY = /^(read_file|view_file|view_file_outline|view_code_item|list_dir|list_directory|grep_search|find_by_name|codebase_search|search_web|read_url_content)$/;
const SHELL_WRITES = /(^|[\s;&|(`])(rm|mv|cp|ln|mkdir|rmdir|touch|chmod|chown|tee|truncate|install|unlink|git|npm|npx|pnpm|yarn)\b|>|\bsed\s+-i/;

function roots(env) {
  const raw = [claudeConfigDir(env), path.join(homeDir(env), '.agents')];
  const real = raw.map((p) => { try { return fs.realpathSync(p); } catch { return p; } });
  return [...new Set([...raw, ...real].map((p) => path.resolve(p)))];
}

function expand(p, env) {
  if (p === '~' || p.startsWith('~/') || p.startsWith('~\\')) return path.join(homeDir(env), p.slice(2));
  return p;
}

function inside(p, root) {
  const rel = path.relative(root, p);
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

const REASON = "Qaid: Claude's skills and settings (~/.claude) and ~/.agents are read-only during Qaid tasks. Work inside the task's folder instead.";

/** A PreToolUse decision for Antigravity: deny writes into protected folders during Qaid dispatches, otherwise nothing. */
export function guardDecision(input, env = process.env) {
  if (env.QAID_DISPATCH !== '1') return null;
  const call = input?.toolCall;
  if (!call || typeof call.name !== 'string') return null;
  const protectedRoots = roots(env);
  if (call.name === 'run_command') {
    const line = String(call.args?.CommandLine ?? '');
    const mentions = protectedRoots.some((r) => line.includes(r)) || /(~|\$HOME|%USERPROFILE%)[\\/]+\.(claude|agents)\b/.test(line);
    return mentions && SHELL_WRITES.test(line) ? { decision: 'deny', reason: REASON } : null;
  }
  if (READ_ONLY.test(call.name)) return null;
  for (const value of Object.values(call.args ?? {})) {
    if (typeof value !== 'string' || !(path.isAbsolute(value) || value.startsWith('~'))) continue;
    const p = path.resolve(expand(value, env));
    if (protectedRoots.some((r) => inside(p, r))) return { decision: 'deny', reason: REASON };
  }
  return null;
}

/** The guard as a small Antigravity plugin. It acts only when Qaid runs a task (QAID_DISPATCH=1). */
export function installGuard(env = process.env) {
  const dir = guardDir(env);
  writeJsonAtomic(path.join(dir, 'plugin.json'), { name: 'qaid-guard', description: "Keeps Claude's folders read-only while Qaid runs a task. Installed by Qaid." });
  writeJsonAtomic(path.join(dir, 'hooks.json'), {
    'qaid-guard': { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: launcherCommand(stateDir(env), 'guard'), timeout: 10 }] }] },
  });
  return dir;
}

export function removeGuard(env = process.env) {
  fs.rmSync(guardDir(env), { recursive: true, force: true });
}
