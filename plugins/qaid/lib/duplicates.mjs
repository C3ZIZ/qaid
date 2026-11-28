import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { geminiDir, agentsSkillsDir } from './agy-config.mjs';
import { claudeConfigDir, homeDir } from './platform.mjs';
import { readJson } from './state.mjs';
import { runCommand } from './proc.mjs';

const SEPARATOR = Buffer.from([0]);

function hashDir(dir) {
  const hash = crypto.createHash('sha256');
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name === '.DS_Store') continue;
      const full = path.join(d, e.name);
      const name = rel ? `${rel}/${e.name}` : e.name;
      if (fs.statSync(full).isDirectory()) walk(full, name);
      else hash.update(name).update(SEPARATOR).update(fs.readFileSync(full)).update(SEPARATOR);
    }
  };
  try { walk(dir, ''); return hash.digest('hex'); } catch { return null; }
}

/** True when both paths are the same folder, or two folders with the same files. */
export function sameSkill(a, b) {
  try { if (fs.realpathSync(a) === fs.realpathSync(b)) return true; } catch { return false; }
  const ha = hashDir(a);
  return ha !== null && ha === hashDir(b);
}

/** Antigravity's plugins, [] without agy, or null when agy could not list them. */
export async function listAgyPlugins(agy, { env, cwd } = {}) {
  if (!agy) return [];
  const r = await runCommand(agy.command, ['plugin', 'list', '--json'], { timeoutMs: 30_000, env, cwd });
  if (r.code !== 0) return null;
  try {
    const list = JSON.parse(r.stdout);
    return Array.isArray(list) ? list : null;
  } catch { return null; }
}

function realOrSelf(p) {
  try { return fs.realpathSync(p); } catch { return path.resolve(p); }
}

function isInside(child, parent) {
  const rel = path.relative(parent, child);
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

/** Folders Qaid must never move anything out of: Claude's own, and ~/.agents, which other tools own. */
function protectedRoots(env) {
  return [claudeConfigDir(env), path.join(homeDir(env), '.agents')].map(realOrSelf);
}

function readNames(dir) {
  try { return fs.readdirSync(dir).sort(); } catch { return []; }
}

/**
 * Old copies of Claude skills on the Antigravity side:
 * - disable: plugins `agy plugin import claude` copied in, still enabled
 * - move: real folders in ~/.gemini/skills named like a Claude skill (links into Claude stay)
 * - differ: folders in ~/.agents/skills that another tool manages and that differ from Claude's
 */
export function findDuplicates({ env = process.env, sources, index, agyPlugins = [] }) {
  const claudePlugins = new Set(sources.plugins.map((p) => p.name));
  const imports = readJson(path.join(geminiDir(env), 'config', 'import_manifest.json'), {})?.imports ?? [];
  const imported = new Set(imports.filter((i) => i?.source === 'claude-code').map((i) => i.name));
  const copiesOfClaude = (agyPlugins ?? []).filter((p) => p && imported.has(p.name) && claudePlugins.has(p.name));
  const disable = copiesOfClaude.filter((p) => p.enabled).map((p) => p.name).sort();
  // Disabled plugins still claim their skill names, so their folders move into the backup too.
  const pluginsDir = path.join(geminiDir(env), 'config', 'plugins');
  const movePlugins = copiesOfClaude
    .filter((p) => typeof p.path === 'string' && isInside(path.resolve(p.path), pluginsDir) && path.resolve(p.path) !== pluginsDir && fs.existsSync(p.path))
    .map((p) => ({ name: p.name, from: path.resolve(p.path) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const move = [];
  const copies = path.join(geminiDir(env), 'skills');
  const roots = protectedRoots(env);
  for (const name of readNames(copies)) {
    if (!index.has(name)) continue;
    const from = path.join(copies, name);
    const st = fs.lstatSync(from);
    if (!st.isDirectory() || st.isSymbolicLink()) continue;
    // ~/.gemini/skills itself may be a link into Claude or ~/.agents: those folders are never copies.
    const real = realOrSelf(from);
    if (real === index.get(name) || roots.some((root) => isInside(real, root))) continue;
    move.push({ name, from });
  }
  const differ = [];
  for (const name of readNames(agentsSkillsDir(env))) {
    const p = path.join(agentsSkillsDir(env), name);
    if (index.has(name) && !sameSkill(p, index.get(name))) differ.push({ name, path: p });
  }
  return { disable, move, movePlugins, differ };
}

export const hasWork = (dup) => Boolean(dup && (dup.disable.length || dup.move.length || dup.movePlugins?.length));

/** Move a folder. Across disks it is copied first; a failed removal afterwards is returned, not thrown. */
function moveDir(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try { fs.renameSync(from, to); return null; }
  catch (e) {
    if (e.code !== 'EXDEV') throw e;
    fs.cpSync(from, to, { recursive: true });
    try { fs.rmSync(from, { recursive: true, force: true }); return null; }
    catch (rmError) { return `copied ${from} into the backup but could not remove it: ${rmError.message}`; }
  }
}

/** Apply the cleanup. onAction is called after each change, so it can be recorded at once. */
export async function applyDuplicates({ dup, agy, env, cwd, backupRoot, onAction = () => {} }) {
  const actions = [];
  const failures = [];
  const record = (a) => { actions.push(a); onAction(a); };
  const roots = protectedRoots(env);
  for (const m of dup.move) {
    const to = path.join(backupRoot, 'gemini-skills', m.name);
    if (roots.some((root) => isInside(realOrSelf(m.from), root))) {
      failures.push(`refused to move ${m.from}: it is inside Claude's folders or ~/.agents`);
      continue;
    }
    try {
      const leftover = moveDir(m.from, to);
      record({ type: 'move', from: m.from, to });
      if (leftover) failures.push(leftover);
    } catch (e) { failures.push(`could not move ${m.from}: ${e.message}`); }
  }
  for (const name of dup.disable) {
    const r = agy
      ? await runCommand(agy.command, ['plugin', 'disable', name], { timeoutMs: 60_000, env, cwd })
      : { code: 1, stdout: '', stderr: 'the Antigravity CLI was not found' };
    if (r.code === 0) record({ type: 'disable-plugin', name });
    else failures.push(`could not disable the Antigravity copy of ${name}: ${(r.stderr || r.stdout).trim()}`);
  }
  for (const m of dup.movePlugins ?? []) {
    const to = path.join(backupRoot, 'gemini-plugins', m.name);
    try {
      const leftover = moveDir(m.from, to);
      record({ type: 'move', from: m.from, to });
      if (leftover) failures.push(leftover);
    } catch (e) { failures.push(`could not move ${m.from}: ${e.message}`); }
  }
  return { actions, failures };
}

/**
 * Reverse recorded actions, newest first. A folder the user re-created is never overwritten.
 * `remaining` holds only the actions that could not be undone, for a later try.
 */
export async function undoActions({ actions, agy, env, cwd }) {
  const done = [];
  const failures = [];
  const remaining = [];
  for (const a of [...actions].reverse()) {
    if (a.type === 'move') {
      const backupThere = fs.existsSync(a.to);
      const originalThere = fs.existsSync(a.from);
      if (!backupThere && originalThere) continue; // already restored by an earlier undo
      if (originalThere) {
        failures.push(`${a.from} exists again, so its backup ${a.to} was left in place`);
        remaining.unshift(a);
        continue;
      }
      try {
        moveDir(a.to, a.from);
        done.push(`restored ${a.from}`);
      } catch (e) {
        failures.push(`could not restore ${a.from}: ${e.message}`);
        remaining.unshift(a);
      }
    } else if (a.type === 'disable-plugin') {
      const r = agy ? await runCommand(agy.command, ['plugin', 'enable', a.name], { timeoutMs: 60_000, env, cwd }) : { code: 1 };
      if (r.code === 0) done.push(`re-enabled the Antigravity copy of ${a.name}`);
      else {
        failures.push(`could not re-enable the Antigravity copy of ${a.name}`);
        remaining.unshift(a);
      }
    }
  }
  return { done, failures, remaining };
}
