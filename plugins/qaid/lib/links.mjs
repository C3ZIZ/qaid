import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from './platform.mjs';

/**
 * Antigravity gives skills a path-shaped name when their skills.json entry path contains a folder
 * named "plugins" (seen with agy 1.5.19), and every Claude plugin lives under ~/.claude/plugins.
 * So each plugin skills folder is listed through a link in Qaid's own folder. The link points at
 * Claude's real folder: nothing is copied, and Claude's folders are never written.
 */
export const linksDir = (env = process.env) => path.join(stateDir(env), 'skill-links');

function linkName(plugin, i) {
  return i === 0 ? plugin.name : `${plugin.name}-${i + 1}`;
}

/** One link path per plugin skills folder, in the same order as the plugins and their folders. */
export function linkPaths(env, plugins) {
  return plugins.flatMap((p) => p.skillDirs.map((_, i) => path.join(linksDir(env), linkName(p, i))));
}

function pointsAt(link, target) {
  try { return fs.lstatSync(link).isSymbolicLink() && fs.realpathSync(link) === fs.realpathSync(target); } catch { return false; }
}

/** Create, re-point and prune the links. Only links inside Qaid's own folder are ever touched. */
export function ensureLinks(env, plugins) {
  const dir = linksDir(env);
  fs.mkdirSync(dir, { recursive: true });
  const wanted = new Map();
  for (const p of plugins) p.skillDirs.forEach((target, i) => wanted.set(linkName(p, i), target));
  for (const name of fs.readdirSync(dir)) {
    const link = path.join(dir, name);
    if (!wanted.has(name) && fs.lstatSync(link).isSymbolicLink()) fs.rmSync(link, { force: true });
  }
  for (const [name, target] of wanted) {
    const link = path.join(dir, name);
    if (pointsAt(link, target)) continue;
    try { if (fs.lstatSync(link).isSymbolicLink()) fs.rmSync(link, { force: true }); } catch { /* no link yet */ }
    // A junction needs no administrator rights on Windows; other systems ignore the type.
    fs.symlinkSync(target, link, 'junction');
  }
  return [...wanted.keys()].map((name) => path.join(dir, name));
}

/** Remove every link Qaid made, then the folder if it is empty. */
export function removeLinks(env = process.env) {
  const dir = linksDir(env);
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return; }
  for (const name of names) {
    const link = path.join(dir, name);
    if (fs.lstatSync(link).isSymbolicLink()) fs.rmSync(link, { force: true });
  }
  try { fs.rmdirSync(dir); } catch { /* not empty: something else is in there */ }
}
