import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from './platform.mjs';
import { resolveAgy } from './locate.mjs';
import { loadConfig } from './refresh.mjs';
import { collectSources, claudeSkillIndex, skillNames } from './sources.mjs';
import { desiredEntries, writeSkillsConfig, removeOwnedEntries, loadSyncState, saveSyncState, geminiDir } from './agy-config.mjs';
import { findDuplicates, applyDuplicates, undoActions, listAgyPlugins, hasWork } from './duplicates.mjs';
import { listAgySkills, checkSkills } from './verify-skills.mjs';
import { autoChecks } from './access.mjs';
import { ensureLinks, removeLinks } from './links.mjs';
import { removeGuard } from './guard.mjs';

/** Share Claude's skills with Antigravity, clean up old copies, and check the result. */
export async function runSync({ env = process.env, dryRun = false, verify = true, now = new Date() } = {}) {
  const dir = stateDir(env);
  fs.mkdirSync(dir, { recursive: true });
  const agy = resolveAgy({ env, config: loadConfig(env) });
  if (!agy && !dryRun) throw new Error('the Antigravity CLI was not found, so nothing was changed. Run /qaid:doctor first');
  const sources = collectSources({ env });
  const index = claudeSkillIndex(sources);
  const desired = desiredEntries(sources, env);
  const clashes = nameClashes([sources.userSkillsDir, ...sources.plugins.flatMap((p) => p.skillDirs)].filter(Boolean));
  const agyPlugins = await listAgyPlugins(agy, { env, cwd: dir });
  const duplicates = findDuplicates({ env, sources, index, agyPlugins });
  const report = { dryRun, agyFound: Boolean(agy), sources, desired, skillCount: index.size, clashes: [...clashes], duplicates, skillsJson: null, actions: [], failures: [], verification: null };
  if (agy && agyPlugins === null) report.failures.push("could not list Antigravity's plugins, so imported copies were not checked or disabled");
  if (dryRun) return report;
  ensureLinks(env, sources.plugins);
  report.skillsJson = writeSkillsConfig({ env, desired });
  saveSyncState(env, { ...loadSyncState(env), shared: true });
  if (hasWork(duplicates)) {
    const backupRoot = path.join(dir, 'backups', now.toISOString().replace(/[:.]/g, '-'));
    // Record the run before the first change and after each one, so an interrupted sync can still be undone.
    const run = { at: now.toISOString(), actions: [] };
    const saveRun = () => {
      const state = loadSyncState(env);
      const runs = state.runs.filter((r) => r.at !== run.at);
      saveSyncState(env, { ...state, runs: [...runs, run] });
    };
    saveRun();
    const { actions, failures } = await applyDuplicates({
      dup: duplicates, agy, env, cwd: dir, backupRoot,
      onAction: (a) => { run.actions.push(a); saveRun(); },
    });
    report.actions = actions;
    report.failures.push(...failures);
    if (!run.actions.length) {
      const state = loadSyncState(env);
      saveSyncState(env, { ...state, runs: state.runs.filter((r) => r.at !== run.at) });
    }
  }
  if (verify && agy && !autoChecks(env)) report.verification = { skipped: true };
  else if (verify && agy) {
    try { report.verification = checkSkills(index, await listAgySkills(agy, { env, cwd: dir }), clashes); }
    catch (e) { report.verification = { ok: false, error: e.message }; }
  }
  return report;
}

/** Skill names found in more than one of the folders: Antigravity loads only one of each. */
function nameClashes(dirs) {
  const seen = new Map();
  for (const dir of dirs) for (const name of skillNames(dir)) seen.set(name, (seen.get(name) ?? 0) + 1);
  return new Set([...seen].filter(([, n]) => n > 1).map(([name]) => name));
}

/**
 * Keep skills.json current, nothing more. Runs at every session start, only after the user
 * turned sharing on with qaid sync, and never moves or disables anything.
 */
export function syncEntries({ env = process.env } = {}) {
  if (!fs.existsSync(geminiDir(env)) || !loadSyncState(env).shared) return null;
  const sources = collectSources({ env });
  ensureLinks(env, sources.plugins);
  return writeSkillsConfig({ env, desired: desiredEntries(sources, env) });
}

/** Reverse every recorded cleanup and remove Qaid's entries from skills.json. */
export async function runUndo({ env = process.env } = {}) {
  const dir = stateDir(env);
  const agy = resolveAgy({ env, config: loadConfig(env) });
  const state = loadSyncState(env);
  const lines = [];
  const failures = [];
  const kept = [];
  for (const run of [...state.runs].reverse()) {
    const r = await undoActions({ actions: run.actions, agy, env, cwd: dir });
    lines.push(...r.done);
    failures.push(...r.failures);
    // Keep only what could not be undone, so a later undo can finish the job.
    if (r.remaining.length) kept.unshift({ ...run, actions: r.remaining });
  }
  saveSyncState(env, { ...loadSyncState(env), runs: kept, shared: false });
  try {
    const removed = removeOwnedEntries({ env });
    if (removed.changed) lines.push(`removed Qaid's entries from ${removed.file}`);
  } catch (e) { failures.push(e.message); }
  removeLinks(env);
  removeGuard(env);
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
    if (d.movePlugins?.length) lines.push(`Would move ${d.movePlugins.length} imported plugin copies out of ~/.gemini/config/plugins into the backup: ${d.movePlugins.map((m) => m.name).join(', ')}`);
    if (!hasWork(d)) lines.push('No old copies to clean up');
  } else {
    if (r.skillsJson) lines.push(r.skillsJson.changed ? `Updated ${r.skillsJson.file}` : `${r.skillsJson.file} was already current`);
    const moved = r.actions.filter((a) => a.type === 'move');
    const movedPlugins = moved.filter((a) => a.to.includes(`${path.sep}gemini-plugins${path.sep}`));
    if (movedPlugins.length) lines.push(`Moved ${movedPlugins.length} imported plugin copies into the backup: ${movedPlugins.map((a) => path.basename(a.from)).join(', ')}`);
    const disabled = r.actions.filter((a) => a.type === 'disable-plugin');
    if (moved.length) lines.push(`Moved ${moved.length} old copies into ${path.dirname(path.dirname(moved[0].to))}`);
    if (disabled.length) lines.push(`Disabled the Antigravity copies of: ${disabled.map((a) => a.name).join(', ')}`);
  }
  for (const f of r.failures) lines.push(`! ${f}`);
  for (const name of r.clashes ?? []) lines.push(`! ${name} is in more than one Claude folder; Antigravity loads only one of them`);
  for (const x of d.differ) lines.push(`! ${x.path} differs from the Claude skill of the same name; another tool manages it, so it was left alone`);
  if (!r.agyFound) lines.push('! The Antigravity CLI was not found, so imported copies could not be checked. Run /qaid:doctor.');
  const v = r.verification;
  if (v?.skipped) lines.push('Automatic checks are off, so Qaid did not ask Antigravity which skills it loads. To check, type /skills in Antigravity.');
  else if (v?.error) lines.push(`! Could not check what Antigravity sees: ${v.error}`);
  else if (v?.ok) lines.push(`✓ Antigravity sees all ${v.total} Claude skills, read from Claude's folders`);
  else if (v) lines.push(`✗ Antigravity is missing ${v.missing.length} and reads ${v.elsewhere.length} from other copies: ${[...v.missing, ...v.elsewhere.map((e) => e.name)].slice(0, 12).join(', ')}`);
  if (!r.dryRun) lines.push('Undo everything with: qaid undo');
  return lines.join('\n');
}
