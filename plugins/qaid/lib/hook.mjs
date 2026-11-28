import { stateDir, pluginRoot } from './platform.mjs';
import { loadQuota, ageMs } from './quota.mjs';
import { refreshQuota, withRefreshLock, RETRY_MS } from './refresh.mjs';
import { installLauncher } from './launcher.mjs';
import { sessionNotice } from './format.mjs';
import { syncEntries } from './sync.mjs';
import { loadRouting, retiringSoon } from './router.mjs';

const REUSE_MS = 2 * 60_000;

/** SessionStart output. Never throws: a failure becomes a message, never a blocked session. */
export async function sessionStart({ env = process.env, now = Date.now } = {}) {
  try {
    const dir = stateDir(env);
    installLauncher(dir, pluginRoot());
    // Follow plugin updates to their new folders. Problems here are reported by /qaid:doctor.
    try { syncEntries({ env }); } catch { /* left for doctor */ }
    let cache = loadQuota(dir);
    const lastAttempt = Date.parse(cache?.lastAttemptAt ?? '');
    const triedRecently = Number.isFinite(lastAttempt) && now() - lastAttempt < RETRY_MS;
    // Skip agy after a recent attempt, so an offline agy does not delay every session start.
    if (ageMs(cache, now()) > REUSE_MS && !triedRecently) {
      cache = (await withRefreshLock(env, () => refreshQuota({ env, timeoutMs: 10_000 }))) ?? cache;
    }
    const soon = retiringSoon(loadRouting(env), now());
    const notice = sessionNotice(cache, now()).line;
    const line = soon.length ? `${notice} · Retiring soon: ${soon.map((r) => `${r.id} ${r.past ? 'retired' : 'retires'} on ${r.date}`).join(', ')}` : notice;
    return {
      systemMessage: line,
      hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: `Qaid: ${line}` },
    };
  } catch (e) {
    return { systemMessage: `Qaid: the startup check failed (${e.message}). Run /qaid:doctor.` };
  }
}
