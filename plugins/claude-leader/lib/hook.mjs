import { stateDir, pluginRoot } from './platform.mjs';
import { loadQuota, ageMs } from './quota.mjs';
import { refreshQuota } from './refresh.mjs';
import { installLauncher } from './launcher.mjs';
import { sessionNotice } from './format.mjs';

const REUSE_MS = 2 * 60_000;

/** SessionStart output. Never throws: a failure becomes a message, never a blocked session. */
export async function sessionStart({ env = process.env, now = Date.now } = {}) {
  try {
    const dir = stateDir(env);
    installLauncher(dir, pluginRoot());
    let cache = loadQuota(dir);
    if (ageMs(cache, now()) > REUSE_MS) cache = await refreshQuota({ env, timeoutMs: 10_000 });
    const { line } = sessionNotice(cache, now());
    return {
      systemMessage: line,
      hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: `Claude Leader: ${line}` },
    };
  } catch (e) {
    return { systemMessage: `Claude Leader: the startup check failed (${e.message}). Run /claude-leader:doctor.` };
  }
}
