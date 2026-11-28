import fs from 'node:fs';
import path from 'node:path';
import { claudeConfigDir } from './platform.mjs';
import { readJson } from './state.mjs';
import { compareVersions } from './locate.mjs';

/** Qaid's own skills tell Claude to dispatch work to Antigravity, so Antigravity never gets them. */
export const SELF = 'qaid';

const isDir = (p) => {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
};

/** Skill folders inside dir: each has a SKILL.md. Dot folders such as .trash are skipped. */
export function skillNames(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  return entries
    .filter((e) => !e.name.startsWith('.') && fs.existsSync(path.join(dir, e.name, 'SKILL.md')))
    .map((e) => e.name)
    .sort();
}

/** The default skills/ folder plus any folders plugin.json declares, if they stay inside the plugin. */
function skillDirsOf(installPath) {
  const manifest = readJson(path.join(installPath, '.claude-plugin', 'plugin.json'), {}) ?? {};
  const declared = ['skills', ...[].concat(manifest.skills ?? []).filter((x) => typeof x === 'string')];
  const dirs = [];
  for (const rel of declared) {
    const dir = path.resolve(installPath, rel);
    const inside = path.relative(installPath, dir);
    if (inside.startsWith('..') || path.isAbsolute(inside)) continue;
    if (isDir(dir) && !dirs.includes(dir)) dirs.push(dir);
  }
  return dirs;
}

export function collectSources({ env = process.env } = {}) {
  const config = claudeConfigDir(env);
  const userDir = path.join(config, 'skills');
  const installed = readJson(path.join(config, 'plugins', 'installed_plugins.json'), {})?.plugins ?? {};
  const enabled = readJson(path.join(config, 'settings.json'), {})?.enabledPlugins ?? {};
  const byName = new Map();
  const skipped = [];
  for (const id of Object.keys(installed).sort()) {
    const list = Array.isArray(installed[id]) ? installed[id] : [];
    const name = id.split('@')[0];
    const entry = list.find((e) => e?.scope === 'user' && typeof e.installPath === 'string');
    if (!entry) {
      if (list.length && name !== SELF) skipped.push({ id, reason: `${list[0]?.scope ?? 'unknown'} scope` });
      continue;
    }
    if (name === SELF) continue;
    if (enabled[id] === false) {
      skipped.push({ id, reason: 'disabled in Claude Code' });
      continue;
    }
    const skillDirs = skillDirsOf(entry.installPath);
    if (!skillDirs.length) continue;
    const candidate = { id, name, version: String(entry.version ?? '0'), installPath: entry.installPath, skillDirs, skills: skillDirs.flatMap(skillNames) };
    const prev = byName.get(name);
    if (!prev) byName.set(name, candidate);
    else if (compareVersions(candidate.version, prev.version) > 0) {
      skipped.push({ id: prev.id, reason: `duplicate of ${id}` });
      byName.set(name, candidate);
    } else skipped.push({ id, reason: `duplicate of ${prev.id}` });
  }
  return { userSkillsDir: isDir(userDir) ? userDir : null, userSkills: skillNames(userDir), plugins: [...byName.values()], skipped };
}

/** Every Claude skill by name, mapped to its real folder. A user skill wins a name clash. */
export function claudeSkillIndex(sources) {
  const index = new Map();
  const add = (dir, name) => {
    if (index.has(name)) return;
    try { index.set(name, fs.realpathSync(path.join(dir, name))); } catch { /* vanished */ }
  };
  if (sources.userSkillsDir) for (const name of sources.userSkills) add(sources.userSkillsDir, name);
  for (const plugin of sources.plugins) for (const dir of plugin.skillDirs) for (const name of skillNames(dir)) add(dir, name);
  return index;
}
