import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from './platform.mjs';
import { resolveAgy } from './locate.mjs';
import { loadConfig } from './refresh.mjs';
import { collectSources, claudeSkillIndex } from './sources.mjs';
import { desiredEntries, writeSkillsConfig, removeOwnedEntries, loadSyncState, saveSyncState, geminiDir } from './agy-config.mjs';
import { findDuplicates, applyDuplicates, undoActions, listAgyPlugins, hasWork } from './duplicates.mjs';
import { listAgySkills, checkSkills } from './verify-skills.mjs';

/** Share Claude's skills with Antigravity, clean up old copies, and check the result. */
export async function runSync({ env = process.env, dryRun = false, verify = true, now = new Date() } = {}) {
  const dir = stateDir(env);
  fs.mkdirSync(dir, { recursive: true });
  const agy = resolveAgy({ env, config: loadConfig(env) });
  const sources = collectSources({ env });
  const index = claudeSkillIndex(sources);
  const desired = desiredEntries(sources);
  const duplicates = findDuplicates({ env, sources, index, agyPlugins: await listAgyPlugins(agy, { env, cwd: dir }) });
  const report = { dryRun, agyFound: Boolean(agy), sources, desired, skillCount: index.size, duplicates, skillsJson: null, actions: [], failures: [], verification: null };
  if (dryRun) return report;
  report.skillsJson = writeSkillsConfig({ env, desired });
  if (hasWork(duplicates)) {
    const backupRoot = path.join(dir, 'backups', now.toISOString().replace(/[:.]/g, '-'));
    const { actions, failures } = await applyDuplicates({ dup: duplicates, agy, env, cwd: dir, backupRoot });
    report.actions = actions;
    report.failures = failures;
    if (actions.length) {
      const state = loadSyncState(env);
      saveSyncState(env, { ...state, runs: [...state.runs, { at: now.toISOString(), actions }] });
    }
  }
  if (verify && agy) {
    try { report.verification = checkSkills(index, await listAgySkills(agy, { env, cwd: dir })); }
    catch (e) { report.verification = { ok: false, error: e.message }; }
  }
  return report;
}

/** Keep skills.json current, nothing more. Runs at every session start; never moves or disables anything. */
export function syncEntries({ env = process.env } = {}) {
  if (!fs.existsSync(geminiDir(env))) return null;
  return writeSkillsConfig({ env, desired: desiredEntries(collectSources({ env })) });
}

/** Reverse every recorded cleanup and remove Qaid's entries from skills.json. */
export async function runUndo({ env = process.env } = {}) {
  const dir = stateDir(env);
  const agy = resolveAgy({ env, config: loadConfig(env) });
  const state = loadSyncState(env);
  const lines = [];
  const failures = [];
  for (const run of [...state.runs].reverse()) {
    const r = await undoActions({ actions: run.actions, agy, env, cwd: dir });
    lines.push(...r.done);
    failures.push(...r.failures);
  }
  const removed = removeOwnedEntries({ env });
  if (removed.changed) lines.push(`removed Qaid's entries from ${removed.file}`);
  // Keep the records when something could not be undone, so a later undo can try again.
  saveSyncState(env, { schemaVersion: 1, ownedEntries: [], runs: failures.length ? state.runs : [] });
  return { lines, failures };
}

export function formatSync(r) {
  const lines = [`Claude skills to share: ${r.skillCount} (from your skills folder and ${r.sources.plugins.length} plugins)`];
  for (const s of r.sources.skipped) lines.push(`  skipped ${s.id}: ${s.reason}`);
  const d = r.duplicates;
  if (r.dryRun) {
    lines.push(`Would point Antigravity at ${r.desired.length} Claude folders in ~/.gemini/config/skills.json`);
    if (d.move.length) lines.push(`Would move ${d.move.length} old copies out of ~/.gemini/skills into a backup: ${d.move.map((m) => m.name).join(', ')}`);
    if (d.disable.length) lines.push(`Would disable ${d.disable.length} plugins Antigravity imported as copies: ${d.disable.join(', ')}`);
    if (!hasWork(d)) lines.push('No old copies to clean up');
  } else {
    if (r.skillsJson) lines.push(r.skillsJson.changed ? `Updated ${r.skillsJson.file}` : `${r.skillsJson.file} was already current`);
    const moved = r.actions.filter((a) => a.type === 'move');
    const disabled = r.actions.filter((a) => a.type === 'disable-plugin');
    if (moved.length) lines.push(`Moved ${moved.length} old copies into ${path.dirname(path.dirname(moved[0].to))}`);
    if (disabled.length) lines.push(`Disabled the Antigravity copies of: ${disabled.map((a) => a.name).join(', ')}`);
    for (const f of r.failures) lines.push(`! ${f}`);
  }
  for (const x of d.differ) lines.push(`! ${x.path} differs from the Claude skill of the same name; another tool manages it, so it was left alone`);
  if (!r.agyFound) lines.push('! The Antigravity CLI was not found, so imported copies could not be checked. Run /qaid:doctor.');
  const v = r.verification;
  if (v?.error) lines.push(`! Could not check what Antigravity sees: ${v.error}`);
  else if (v?.ok) lines.push(`✓ Antigravity sees all ${v.total} Claude skills, read from Claude's folders`);
  else if (v) lines.push(`✗ Antigravity is missing ${v.missing.length} and reads ${v.elsewhere.length} from other copies: ${[...v.missing, ...v.elsewhere.map((e) => e.name)].slice(0, 12).join(', ')}`);
  if (!r.dryRun) lines.push('Undo everything with: qaid undo');
  return lines.join('\n');
}
