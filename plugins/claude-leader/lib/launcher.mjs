import path from 'node:path';
import { shellPath } from './platform.mjs';
import { readText, writeTextAtomic } from './state.mjs';

/** Runs the CLI of the plugin version named in ../plugin-root.txt. Written into the state folder. */
export const LAUNCHER_SOURCE = `#!/usr/bin/env node
// Claude Leader launcher, written by the plugin's startup hook. Do not edit.
// It runs the CLI of the plugin version recorded in ../plugin-root.txt, so the
// status line and commands keep working when the plugin updates to a new folder.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const stateDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const command = process.argv[2];
let root = '';
try { root = fs.readFileSync(path.join(stateDir, 'plugin-root.txt'), 'utf8').trim(); } catch {}
const cli = root ? path.join(root, 'lib', 'cli.mjs') : '';
if (!cli || !fs.existsSync(cli)) {
  if (command === 'statusline') { console.log('AG ?'); process.exit(0); }
  console.error('Claude Leader is not set up yet. Start a new Claude Code session so its startup hook can run, then try again.');
  process.exit(1);
}
const { main } = await import(pathToFileURL(cli).href);
process.exitCode = await main(process.argv.slice(2));
`;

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
