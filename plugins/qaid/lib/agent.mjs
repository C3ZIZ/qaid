import path from 'node:path';
import { pluginRoot } from './platform.mjs';
import { runCommand } from './proc.mjs';

export const schemaPath = (name) => path.join(pluginRoot(), 'schemas', `${name}.schema.json`);

const firstLine = (text) => String(text ?? '').split(/\r?\n/).map((s) => s.trim()).find(Boolean) ?? '';
const QUOTA = /quota|exhausted|prepaid balance|out of credits/i;
const TIMEOUT = /timed? ?out|timeout|deadline/i;

/** Run one Antigravity turn. The brief goes on stdin, so long briefs work on every system. */
export async function runAgent({ agy, model, prompt, cwd, env = process.env, timeoutMs, schemaFile, conversationId, skipPermissions = false }) {
  const args = ['--model', model, '--output-format', 'json', '--print-timeout', `${Math.ceil(timeoutMs / 1000)}s`];
  if (schemaFile) args.push('--json-schema', schemaFile);
  if (conversationId) args.push('--conversation', conversationId);
  if (skipPermissions) args.push('--dangerously-skip-permissions');
  const r = await runCommand(agy.command, args, { input: prompt, cwd, env: { ...env, QAID_DISPATCH: '1' }, timeoutMs: timeoutMs + 30_000 });
  if (r.timedOut) return { ok: false, kind: 'timeout', error: `no answer within ${Math.round(timeoutMs / 60_000)} minutes`, conversationId };
  let top = null;
  try { top = JSON.parse(r.stdout); } catch { /* handled below */ }
  if (!top) {
    const error = firstLine(r.stderr) || firstLine(r.stdout) || `agy exited with code ${r.code}`;
    return { ok: false, kind: QUOTA.test(error) ? 'quota' : (r.code === 0 ? 'bad-output' : 'crash'), error, conversationId };
  }
  const cid = top.conversation_id || conversationId;
  if (top.status !== 'SUCCESS') {
    const error = firstLine(top.error ?? top.response) || `agy reported ${top.status}`;
    const kind = QUOTA.test(error) ? 'quota' : (TIMEOUT.test(error) && cid ? 'timeout' : 'error');
    return { ok: false, kind, error, conversationId: cid };
  }
  return { ok: true, conversationId: cid, response: top.response ?? '', report: top.structured_output ?? null, usage: top.usage ?? {} };
}
