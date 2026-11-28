import fs from 'node:fs';
import path from 'node:path';
import { claudeConfigDir, homeDir, stateDir } from './platform.mjs';
import { writeJsonAtomic } from './state.mjs';
import { launcherCommand } from './launcher.mjs';
import { geminiDir } from './agy-config.mjs';

export const guardDir = (env = process.env) => path.join(geminiDir(env), 'config', 'plugins', 'qaid-guard');

const READ_ONLY_TOOLS = /^(read_file|view_file|view_file_outline|view_code_item|list_dir|list_directory|grep_search|find_by_name|codebase_search|search_web|read_url_content)$/;
const PATH_KEY = /path|file|dir|cwd|target|dest|source|location/i;
const WRITERS = /(^|[\s(`])(rm|mv|cp|ln|mkdir|rmdir|touch|chmod|chown|tee|truncate|install|unlink|dd|rsync|git|python3?|node|perl|ruby|bash|sh|zsh)\b|>|\bsed\s+-i/;
const DOT_MENTION = /(^|[\s'"/=~])\.(claude|agents|ssh)([\\/\s'"]|$)/i;
const REASON = "Qaid: ~/.claude, ~/.agents and ~/.ssh are read-only during Qaid tasks, and so is the main checkout. Work inside the task's own folder.";

/** macOS and Windows file systems ignore case by default. */
const fold = (p) => (process.platform === 'darwin' || process.platform === 'win32' ? p.toLowerCase() : p);

function protectedRoots(env) {
  const raw = [claudeConfigDir(env), path.join(homeDir(env), '.agents'), path.join(homeDir(env), '.ssh')];
  return [...new Set(raw.flatMap((p) => [path.resolve(p), realish(path.resolve(p))]))];
}

/** realpath through the nearest existing ancestor, so links and not-yet-created files both resolve. */
function realish(p) {
  let cur = p;
  const rest = [];
  for (;;) {
    try { return path.join(fs.realpathSync(cur), ...rest); }
    catch {
      const parent = path.dirname(cur);
      if (parent === cur) return p;
      rest.unshift(path.basename(cur));
      cur = parent;
    }
  }
}

function resolveArg(value, base, env) {
  const expanded = value === '~' || value.startsWith('~/') || value.startsWith('~\\') ? path.join(homeDir(env), value.slice(2)) : value;
  return path.resolve(base ?? process.cwd(), expanded);
}

function isInside(p, root) {
  const rel = path.relative(fold(root), fold(p));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

const either = (p, root) => isInside(p, root) || isInside(realish(p), root);

function isProtected(p, env) {
  return protectedRoots(env).some((root) => either(p, root));
}

/** Inside the user's repository but outside the task's worktree: the main checkout. */
function outsideTask(p, env) {
  if (!env.QAID_REPO || !env.QAID_WORKTREE) return false;
  return either(p, path.resolve(env.QAID_REPO)) && !either(p, path.resolve(env.QAID_WORKTREE));
}

function shellTouchesProtected(line, runIn, env) {
  const roots = protectedRoots(env).map(fold);
  for (const segment of line.split(/&&|\|\||;|\|/)) {
    const seg = segment.replace(/\d?>\s*\/dev\/null/g, '');
    if (!WRITERS.test(seg)) continue;
    if (roots.some((r) => fold(seg).includes(r)) || DOT_MENTION.test(seg) || (runIn && isProtected(runIn, env))) return true;
  }
  return false;
}

/** A PreToolUse decision for Antigravity: during Qaid dispatches, deny writes into protected folders; otherwise nothing. */
export function guardDecision(input, env = process.env) {
  if (env.QAID_DISPATCH !== '1') return null;
  const call = input?.toolCall;
  if (!call || typeof call.name !== 'string') return null;
  const base = input.cwd ?? (Array.isArray(input.workspacePaths) ? input.workspacePaths[0] : undefined);
  const args = call.args ?? {};
  if (call.name === 'run_command') {
    const cwdArg = Object.entries(args).find(([k, v]) => /cwd|dir/i.test(k) && typeof v === 'string')?.[1];
    const runIn = cwdArg ? resolveArg(cwdArg, base, env) : null;
    return shellTouchesProtected(String(args.CommandLine ?? ''), runIn, env) ? { decision: 'deny', reason: REASON } : null;
  }
  if (READ_ONLY_TOOLS.test(call.name)) return null;
  for (const [key, value] of Object.entries(args)) {
    if (!PATH_KEY.test(key) || typeof value !== 'string' || !value.trim()) continue;
    const p = resolveArg(value, base, env);
    if (isProtected(p, env) || outsideTask(p, env)) return { decision: 'deny', reason: REASON };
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
