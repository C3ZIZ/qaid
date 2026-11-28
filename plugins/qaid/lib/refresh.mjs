import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from './platform.mjs';
import { readJson, tryLock, touchLock } from './state.mjs';
import { resolveAgy } from './locate.mjs';
import { readUsage, recordQuota } from './quota.mjs';

export const RETRY_MS = 60_000;

/**
 * Run fn while holding the refresh lock. The lock is kept afterwards: its age is the
 * one-minute back-off timer, whether or not the attempt managed to save anything.
 */
export async function withRefreshLock(env, fn) {
  const dir = stateDir(env);
  fs.mkdirSync(dir, { recursive: true });
  const lock = path.join(dir, 'refresh.lock');
  if (!tryLock(lock, RETRY_MS)) return null;
  try { return await fn(); } finally { touchLock(lock); }
}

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
    : { status: 'error', error: 'The Antigravity CLI (agy) was not found. Run /qaid:doctor.' };
  return recordQuota(dir, result);
}
