import path from 'node:path';
import { stateDir, pluginRoot } from './platform.mjs';
import { tryLock, unlock } from './state.mjs';
import { loadQuota, ageMs } from './quota.mjs';
import { refreshQuota } from './refresh.mjs';
import { installLauncher } from './launcher.mjs';
import { sessionNotice } from './format.mjs';

const REUSE_MS = 2 * 60_000;
const RETRY_MS = 60_000;

/** SessionStart output. Never throws: a failure becomes a message, never a blocked session. */
export async function sessionStart({ env = process.env, now = Date.now } = {}) {
  try {
    const dir = stateDir(env);
    installLauncher(dir, pluginRoot());
    let cache = loadQuota(dir);
    const lastAttempt = Date.parse(cache?.lastAttemptAt ?? '');
    const triedRecently = Number.isFinite(lastAttempt) && now() - lastAttempt < RETRY_MS;
    // Skip agy after a recent failed attempt, so an offline agy does not delay every session start.
    if (ageMs(cache, now()) > REUSE_MS && !triedRecently) {
      const lock = path.join(dir, 'refresh.lock');
      if (tryLock(lock, RETRY_MS)) {
        try { cache = await refreshQuota({ env, timeoutMs: 10_000 }); } finally { unlock(lock); }
      }
    }
    const { line } = sessionNotice(cache, now());
    return {
      systemMessage: line,
      hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: `Qaid: ${line}` },
    };
  } catch (e) {
    return { systemMessage: `Qaid: the startup check failed (${e.message}). Run /qaid:doctor.` };
  }
}
