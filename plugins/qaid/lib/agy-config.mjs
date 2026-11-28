import fs from 'node:fs';
import path from 'node:path';
import { homeDir, stateDir } from './platform.mjs';
import { readJson, readText, writeJsonAtomic } from './state.mjs';
import { linkPaths } from './links.mjs';

export const geminiDir = (env = process.env) => path.join(homeDir(env), '.gemini');
export const agentsSkillsDir = (env = process.env) => path.join(homeDir(env), '.agents', 'skills');
export const skillsJsonPath = (env = process.env) => path.join(geminiDir(env), 'config', 'skills.json');
export const syncStatePath = (env = process.env) => path.join(stateDir(env), 'sync-state.json');

function samePath(a, b) {
  const norm = (p) => {
    const r = path.resolve(p);
    return process.platform === 'win32' ? r.toLowerCase() : r;
  };
  return norm(a) === norm(b);
}

/** The folders Antigravity should read: the user's skills folder, and a link to each plugin skills folder. */
export function desiredEntries(sources, env = process.env) {
  return [sources.userSkillsDir, ...linkPaths(env, sources.plugins)].filter(Boolean);
}

export function loadSyncState(env = process.env) {
  const s = readJson(syncStatePath(env), null);
  return s && s.schemaVersion === 1 && Array.isArray(s.ownedEntries) && Array.isArray(s.runs)
    ? { shared: false, ...s }
    : { schemaVersion: 1, ownedEntries: [], runs: [], shared: false };
}

export function saveSyncState(env, state) {
  writeJsonAtomic(syncStatePath(env), state);
}

function readSkillsJson(file) {
  const raw = readText(file);
  if (raw == null || !raw.trim()) return {};
  let parsed = null;
  // \s also matches a byte order mark.
  try { parsed = JSON.parse(raw.replace(/^\s+/, '')); } catch { /* reported below */ }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${file} is not valid JSON, so it was left unchanged`);
  }
  return parsed;
}

/** skills.json with Qaid's entries replaced by `desired`. Entries Qaid does not own stay exactly as they are. */
export function mergeEntries(current, owned, desired) {
  const entries = Array.isArray(current.entries) ? current.entries : [];
  const isOwned = (e) => e && typeof e.path === 'string' && owned.some((o) => samePath(o, e.path));
  const foreign = entries.filter((e) => !isOwned(e));
  const taken = (p) => foreign.some((e) => e && typeof e.path === 'string' && samePath(e.path, p));
  const ours = desired.filter((p) => !taken(p));
  return { config: { ...current, entries: [...foreign, ...ours.map((p) => ({ path: p }))] }, owned: ours };
}

export function writeSkillsConfig({ env = process.env, desired }) {
  const file = skillsJsonPath(env);
  const current = readSkillsJson(file);
  const state = loadSyncState(env);
  const { config, owned } = mergeEntries(current, state.ownedEntries, desired);
  const changed = JSON.stringify(config) !== JSON.stringify(current);
  if (changed) writeJsonAtomic(file, config);
  if (JSON.stringify(owned) !== JSON.stringify(state.ownedEntries)) saveSyncState(env, { ...state, ownedEntries: owned });
  return { file, changed, owned };
}

export function removeOwnedEntries({ env = process.env } = {}) {
  const file = skillsJsonPath(env);
  const state = loadSyncState(env);
  if (!state.ownedEntries.length) return { file, changed: false };
  const { config } = mergeEntries(readSkillsJson(file), state.ownedEntries, []);
  if (!config.entries.length && Object.keys(config).length === 1) fs.rmSync(file, { force: true });
  else writeJsonAtomic(file, config);
  saveSyncState(env, { ...state, ownedEntries: [] });
  return { file, changed: true };
}
