import path from 'node:path';
import { runCommand } from './proc.mjs';
import { sameSkill } from './duplicates.mjs';

/** The skills Antigravity loads, from `agy -p /skills` (no model tokens). */
export async function listAgySkills(agy, { env, cwd } = {}) {
  const r = await runCommand(agy.command, ['-p', '/skills', '--output-format', 'json', '--print-timeout', '60s'], { timeoutMs: 70_000, env, cwd });
  if (r.code !== 0) throw new Error(`agy /skills failed: ${(r.stderr || r.stdout || `exit code ${r.code}`).trim().split('\n')[0]}`);
  let skills;
  try { skills = JSON.parse(r.stdout)?.command?.data?.skills; } catch { /* reported below */ }
  if (!Array.isArray(skills)) throw new Error('agy /skills did not return a skill list');
  return skills.filter((s) => s && typeof s.name === 'string' && typeof s.path === 'string');
}

/** Every Claude skill must reach Antigravity under its own name, read from its Claude folder or an identical copy. */
export function checkSkills(index, agySkills, clashes = new Set()) {
  const byName = new Map(agySkills.map((s) => [s.name, s]));
  const missing = [];
  const elsewhere = [];
  for (const [name, dir] of index) {
    if (clashes.has(name)) continue; // reported separately: Antigravity loads only one of them
    const found = byName.get(name);
    if (!found) missing.push(name);
    else if (!sameSkill(path.dirname(found.path), dir)) elsewhere.push({ name, path: found.path });
  }
  return { ok: !missing.length && !elsewhere.length, total: index.size, missing, elsewhere };
}
