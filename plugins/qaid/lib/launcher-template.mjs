#!/usr/bin/env node
// Qaid launcher, copied into the state folder by the plugin's startup hook. Do not edit.
// It runs the CLI of the plugin version recorded in ../plugin-root.txt, so the status
// line and commands keep working when the plugin updates to a new folder. When that
// folder is gone or broken, it still shows the user's own status line, and it can
// remove the Qaid status line by itself.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const stateDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const bareStatusline = args[0] === 'statusline' && args.length === 1;
const OURS = /qaid[\\/]+bin[\\/]+qaid\.mjs"?\s+statusline/;

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; }
}

function originalStatusline() {
  return readJson(path.join(stateDir, 'statusline-state.json'))?.original ?? null;
}

function fallbackStatusline() {
  let stdin = '';
  try { if (!process.stdin.isTTY) stdin = fs.readFileSync(0, 'utf8'); } catch { /* no stdin */ }
  const command = originalStatusline()?.command;
  let theirs = '';
  if (command && !OURS.test(command)) {
    const bash = process.platform === 'win32'
      ? [process.env.CLAUDE_CODE_GIT_BASH_PATH, 'C:\\Program Files\\Git\\bin\\bash.exe'].find((p) => p && fs.existsSync(p))
      : null;
    const options = { input: stdin, encoding: 'utf8', timeout: 1500, windowsHide: true };
    const r = bash ? spawnSync(bash, ['-c', command], options) : spawnSync(command, { ...options, shell: true });
    theirs = String(r.stdout ?? '').split(/\r?\n/)[0].trim();
  }
  fs.writeSync(1, `${theirs ? `${theirs} │ ` : ''}AG ?\n`);
  process.exit(0);
}

function fallbackUninstall() {
  const file = path.join(process.env.CLAUDE_CONFIG_DIR || path.dirname(stateDir), 'settings.json');
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); }
  catch { console.error(`${file} could not be read, so nothing was changed.`); process.exit(1); }
  let settings;
  try { settings = JSON.parse(raw.replace(/^\uFEFF/, '')); }
  catch { console.error(`${file} is not valid JSON, so it was left unchanged.`); process.exit(1); }
  if (!OURS.test(settings?.statusLine?.command ?? '')) {
    console.error("The current status line is not Qaid's, so it was left unchanged.");
    process.exit(1);
  }
  const backupDir = path.join(stateDir, 'backups', new Date().toISOString().replace(/[:.]/g, '-'));
  fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(backupDir, 'settings.json'), raw, { mode: 0o600 });
  const previous = originalStatusline();
  if (previous) settings.statusLine = previous;
  else delete settings.statusLine;
  // Writing in place keeps a symlinked settings.json linked and keeps its permissions.
  fs.writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`);
  fs.rmSync(path.join(stateDir, 'statusline-state.json'), { force: true });
  console.log(previous ? 'Removed. Your previous status line is back.' : 'Removed.');
  process.exit(0);
}

let root = '';
try { root = fs.readFileSync(path.join(stateDir, 'plugin-root.txt'), 'utf8').trim(); } catch { /* not set up */ }
const cli = root ? path.join(root, 'lib', 'cli.mjs') : '';
let main = null;
if (cli && fs.existsSync(cli)) {
  try { ({ main } = await import(pathToFileURL(cli).href)); } catch { main = null; }
}
if (!main) {
  if (bareStatusline) fallbackStatusline();
  if (args[0] === 'statusline' && args[1] === 'uninstall') fallbackUninstall();
  console.error('Qaid cannot find its plugin files. Start a new Claude Code session so its startup hook can run, then try again. If you removed the Qaid plugin, run this launcher with "statusline uninstall" to restore your own status line, then delete ~/.claude/qaid.');
  process.exit(1);
}
try {
  process.exitCode = await main(args);
} catch (e) {
  if (bareStatusline) fallbackStatusline();
  console.error(`Qaid failed: ${e.message}. Run /qaid:doctor.`);
  process.exit(1);
}
