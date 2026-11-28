import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from './platform.mjs';
import { readJson } from './state.mjs';
import { resolveAgy } from './locate.mjs';
import { readUsage, recordQuota } from './quota.mjs';

export function loadConfig(env = process.env) {
  const c = readJson(path.join(stateDir(env), 'config.json'), {});
  return c && typeof c === 'object' && !Array.isArray(c) ? c : {};
}

/** Read quota once and save it. Runs agy inside the state folder, not the user's project. */
export async function refreshQuota({ env = process.env, timeoutMs = 30_000 } = {}) {
  const dir = stateDir(env);
  fs.mkdirSync(dir, { recursive: true });
  const agy = resolveAgy({ env, config: loadConfig(env) });
  const result = agy
    ? await readUsage(agy, { timeoutMs, cwd: dir, env })
    : { status: 'error', error: 'The Antigravity CLI (agy) was not found. Run /claude-leader:doctor.' };
  return recordQuota(dir, result);
}
