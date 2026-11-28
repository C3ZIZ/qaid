import { runShell } from './proc.mjs';
import { changedFiles } from './worktree.mjs';

export function globMatch(glob, file) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') { re += '.*'; i++; if (glob[i + 1] === '/') i++; }
    else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`).test(file.split('\\').join('/'));
}

const tail = (text, n) => (text.length > n ? `…${text.slice(-n)}` : text);

/** Gate 0, free: the project's checks pass, the task changed something, and only where it was allowed to. */
export async function gate0({ dir, base, checks = [], allow = [], env = process.env, timeoutMs = 15 * 60_000 }) {
  const files = changedFiles(dir, base);
  const results = [];
  for (const cmd of checks) {
    const r = await runShell(cmd, { cwd: dir, env, timeoutMs });
    results.push({ cmd, ok: r.code === 0 && !r.timedOut, output: tail(`${r.stdout}${r.stderr}`, 4000) });
  }
  const problems = [];
  if (!files.length) problems.push('the task changed no files');
  for (const r of results) if (!r.ok) problems.push(`check failed: ${r.cmd}`);
  const outside = allow.length ? files.filter((f) => !allow.some((g) => globMatch(g, f))) : [];
  if (outside.length) problems.push(`changed files outside the allowed paths: ${outside.join(', ')}`);
  return { ok: !problems.length, files, checks: results, problems };
}
