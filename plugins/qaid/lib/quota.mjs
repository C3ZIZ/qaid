import path from 'node:path';
import { runCommand } from './proc.mjs';
import { readJson, writeJsonAtomic } from './state.mjs';

const LABELS = { gemini: 'Gemini', '3p': 'Claude+GPT' };
const SHORT = { gemini: 'Gem', '3p': 'C+G' };

function fraction(value) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : null;
}

/** agy reports 1970-01-01 for a bucket that was never used: no reset is pending. */
function resetTime(value) {
  const t = Date.parse(value ?? '');
  return Number.isFinite(t) && t > 0 ? new Date(t).toISOString() : null;
}

function groupKey(group, buckets) {
  const id = buckets.map((b) => b.id).find((x) => typeof x === 'string' && x.includes('-'));
  if (id) return id.slice(0, id.lastIndexOf('-'));
  return String(group.name ?? 'group').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'group';
}

function modelNames(description) {
  const m = /:\s*(.+)$/.exec(String(description ?? ''));
  return m ? m[1].split(',').map((s) => s.trim()).filter(Boolean) : [];
}

/** Normalize the parsed JSON of `agy -p /usage --output-format json`. */
export function parseUsage(top) {
  const groups = top?.command?.data?.groups;
  if (!Array.isArray(groups)) throw new Error('agy /usage output has no quota groups');
  return groups.map((group) => {
    const buckets = Array.isArray(group.buckets) ? group.buckets : [];
    const pick = (window) => {
      const b = buckets.find((x) => x.window === window);
      return b ? { remaining: fraction(b.remaining_fraction), resetAt: resetTime(b.reset_time) } : null;
    };
    const key = groupKey(group, buckets);
    const name = String(group.name ?? key);
    return {
      key,
      label: LABELS[key] ?? name,
      short: SHORT[key] ?? name.slice(0, 6),
      models: modelNames(group.description),
      h5: pick('5h'),
      weekly: pick('weekly'),
    };
  });
}

function firstLine(text) {
  return String(text ?? '').split(/\r?\n/).map((s) => s.trim()).find(Boolean) ?? '';
}

/** Read quota from agy. Costs no model tokens. Never throws. */
export async function readUsage(agy, { timeoutMs = 30_000, cwd, env } = {}) {
  const args = ['-p', '/usage', '--output-format', 'json', '--print-timeout', `${Math.ceil(timeoutMs / 1000)}s`];
  const r = await runCommand(agy.command, args, { timeoutMs, cwd, env });
  if (r.timedOut) return { status: 'error', error: 'agy did not answer /usage in time' };
  if (r.code === 2) return { status: 'api-key' };
  if (r.code !== 0) return { status: 'error', error: firstLine(r.stderr) || firstLine(r.stdout) || `agy exited with code ${r.code}` };
  let top;
  try { top = JSON.parse(r.stdout); }
  catch { return { status: 'error', error: 'agy /usage did not return JSON' }; }
  if (top?.status && top.status !== 'SUCCESS') return { status: 'error', error: firstLine(top.error ?? top.response) || `agy reported ${top.status}` };
  try { return { status: 'ok', groups: parseUsage(top) }; }
  catch (e) { return { status: 'error', error: e.message }; }
}

export const cacheFile = (dir) => path.join(dir, 'quota-cache.json');

export function loadQuota(dir) {
  const c = readJson(cacheFile(dir));
  return c && c.schemaVersion === 1 && Array.isArray(c.groups) ? c : null;
}

/** Save a read result. A failed read keeps the last good groups and records the error. */
export function recordQuota(dir, result, now = Date.now()) {
  const at = new Date(now).toISOString();
  const prev = loadQuota(dir);
  let next;
  if (result.status === 'ok') {
    next = { schemaVersion: 1, mode: 'account', readAt: at, lastAttemptAt: at, groups: result.groups, lastError: null };
  } else if (result.status === 'api-key') {
    next = { schemaVersion: 1, mode: 'api-key', readAt: at, lastAttemptAt: at, groups: [], lastError: null };
  } else {
    next = {
      schemaVersion: 1,
      mode: prev?.mode ?? 'unknown',
      readAt: prev?.readAt ?? null,
      lastAttemptAt: at,
      groups: prev?.groups ?? [],
      lastError: { at, message: String(result.error ?? 'unknown error') },
    };
  }
  writeJsonAtomic(cacheFile(dir), next);
  return next;
}

export function ageMs(cache, now = Date.now()) {
  const t = Date.parse(cache?.readAt ?? '');
  return Number.isFinite(t) ? now - t : Infinity;
}
