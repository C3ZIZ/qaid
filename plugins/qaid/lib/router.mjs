import path from 'node:path';
import { pluginRoot, stateDir } from './platform.mjs';
import { readJson } from './state.mjs';
import { groupOf } from './models.mjs';

export function loadRouting(env = process.env) {
  const base = readJson(path.join(pluginRoot(), 'config', 'routing.default.json'), {}) ?? {};
  const user = readJson(path.join(stateDir(env), 'config.json'), {})?.routing ?? {};
  return {
    ...base,
    ...user,
    profiles: { ...base.profiles, ...user.profiles },
    reserves: { ...base.reserves, ...user.reserves },
    timeoutMinutes: { ...base.timeoutMinutes, ...user.timeoutMinutes },
    retires: { ...base.retires, ...user.retires },
  };
}

export function profileFor({ size = 'M', risk = 'low', kind = 'feature' } = {}) {
  if (kind === 'review') return 'reviewer';
  if (risk === 'high' || kind === 'debug') return 'hard';
  if (kind === 'docs' || kind === 'mechanical') return 'mechanical';
  if (size === 'L') return 'large';
  if (size === 'S' || kind === 'tests') return 'small';
  return 'feature';
}

function lowBucket(group, reserves) {
  if (group.h5?.remaining != null && group.h5.remaining < reserves.h5) return 'h5';
  if (group.weekly?.remaining != null && group.weekly.remaining < reserves.weekly) return 'weekly';
  return null;
}

/**
 * The first candidate that the account has, that has not retired, and whose quota group is above
 * its reserve. With none left, `wait` names a model blocked only by a 5-hour reset that is near.
 */
export function route(task, { routing, models, quota, now = Date.now(), exclude = [] }) {
  const profile = profileFor(task);
  const candidates = task.model ? [task.model] : (routing.profiles?.[profile] ?? []);
  const skipped = [];
  let wait = null;
  for (const id of candidates) {
    if (exclude.includes(id)) { skipped.push({ id, reason: 'already tried' }); continue; }
    const model = models.find((m) => m.id === id);
    if (!model) { skipped.push({ id, reason: 'not available on this account' }); continue; }
    const retires = routing.retires?.[id];
    if (retires && now >= Date.parse(retires)) { skipped.push({ id, reason: `retired on ${retires}` }); continue; }
    const groupKey = groupOf(model, quota?.groups ?? []);
    const group = (quota?.groups ?? []).find((g) => g.key === groupKey);
    const low = group ? lowBucket(group, routing.reserves ?? {}) : null;
    if (low) {
      const name = low === 'h5' ? '5-hour' : 'weekly';
      skipped.push({ id, reason: `${group.label} ${name} quota is below the reserve` });
      const resetAt = Date.parse(group.h5?.resetAt ?? '');
      const weeklyOk = !(group.weekly?.remaining != null && group.weekly.remaining < (routing.reserves?.weekly ?? 0));
      if (!wait && low === 'h5' && weeklyOk && resetAt - now <= (routing.waitForResetMinutes ?? 0) * 60_000) {
        wait = { model: id, until: new Date(resetAt).toISOString() };
      }
      continue;
    }
    return { profile, model: id, name: model.name, group: groupKey, skipped };
  }
  return { profile, model: null, skipped, wait };
}

/** Models in the table that retire within `days`, for the session-start warning. */
export function retiringSoon(routing, now = Date.now(), days = 7) {
  return Object.entries(routing.retires ?? {})
    .map(([id, date]) => ({ id, date, at: Date.parse(date) }))
    .filter((r) => Number.isFinite(r.at) && r.at >= now - 86_400_000 && r.at - now <= days * 86_400_000)
    .map(({ id, date, at }) => ({ id, date, past: at < now }));
}
