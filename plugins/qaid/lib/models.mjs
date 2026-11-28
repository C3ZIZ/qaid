import fs from 'node:fs';
import path from 'node:path';
import { runCommand } from './proc.mjs';
import { readJson, writeJsonAtomic } from './state.mjs';

/** `agy models` prints "<id>\t<display name>" per model, after a "Fetching…" line. */
export function parseModels(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.split('\t'))
    .filter((parts) => parts.length >= 2 && parts[0].trim() && !/\s/.test(parts[0].trim()))
    .map(([id, name]) => ({ id: id.trim(), name: name.trim() }));
}

const cacheFile = (dir) => path.join(dir, 'models-cache.json');

async function readModels(agy, { env, cwd }) {
  const r = await runCommand(agy.command, ['models'], { timeoutMs: 60_000, env, cwd });
  if (r.code !== 0) return null;
  const models = parseModels(r.stdout);
  return models.length ? models : null;
}

/** The account's models, read at most once a day. Falls back to the last list when agy fails. */
export async function currentModels({ agy, env = process.env, dir, maxAgeMs = 24 * 3600_000, now = Date.now() }) {
  const cached = readJson(cacheFile(dir));
  const fresh = cached?.schemaVersion === 1 && Array.isArray(cached.models) && now - Date.parse(cached.readAt) < maxAgeMs;
  if (fresh) return cached.models;
  fs.mkdirSync(dir, { recursive: true });
  const models = agy ? await readModels(agy, { env, cwd: dir }) : null;
  if (!models) return Array.isArray(cached?.models) ? cached.models : [];
  writeJsonAtomic(cacheFile(dir), { schemaVersion: 1, readAt: new Date(now).toISOString(), models });
  return models;
}

/** The quota group a model draws from: its display name, without the effort in brackets, is in the group's list. */
export function groupOf(model, groups) {
  const base = model.name.replace(/\s*\([^)]*\)\s*$/, '');
  return groups.find((g) => g.models.includes(model.name) || g.models.includes(base))?.key ?? null;
}
