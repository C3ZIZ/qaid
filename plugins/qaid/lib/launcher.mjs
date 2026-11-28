import fs from 'node:fs';
import path from 'node:path';
import { shellPath } from './platform.mjs';
import { readText, writeTextAtomic } from './state.mjs';

/** The launcher's source. It lives in its own file so the syntax check covers it. */
export const LAUNCHER_SOURCE = fs.readFileSync(new URL('./launcher-template.mjs', import.meta.url), 'utf8');

export function launcherPath(dir) {
  return path.join(dir, 'bin', 'qaid.mjs');
}

/** The shell command that runs the launcher, with forward slashes on every OS. */
export function launcherCommand(dir, sub) {
  return `node "${shellPath(launcherPath(dir))}" ${sub}`;
}

/** Point the launcher at `root` and (re)write it when its source changed. */
export function installLauncher(dir, root) {
  const rootFile = path.join(dir, 'plugin-root.txt');
  if (readText(rootFile)?.trim() !== root) writeTextAtomic(rootFile, `${root}\n`);
  if (readText(launcherPath(dir)) !== LAUNCHER_SOURCE) writeTextAtomic(launcherPath(dir), LAUNCHER_SOURCE);
}
