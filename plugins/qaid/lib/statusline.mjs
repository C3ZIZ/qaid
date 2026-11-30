import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { claudeConfigDir, stateDir, pluginRoot } from './platform.mjs';
import { readJson, readText, writeJsonAtomic, backupText } from './state.mjs';
import { loadQuota, ageMs } from './quota.mjs';
import { statusSegment } from './format.mjs';
import { runShell } from './proc.mjs';
import { launcherCommand, installLauncher } from './launcher.mjs';
import { autoChecks } from './access.mjs';

const REFRESH_AFTER_MS = 5 * 60_000;
const RETRY_AFTER_MS = 60_000;
const OURS = /qaid[\\/]+bin[\\/]+qaid\.mjs"?\s+statusline/;

export function isQaidStatusline(command, env = process.env) {
  if (typeof command !== 'string') return false;
  return OURS.test(command) || command === launcherCommand(stateDir(env), 'statusline');
}

/** Refresh when the reading is over 5 minutes old and nothing was tried in the last minute. */
export function shouldRefresh(cache, now = Date.now()) {
  if (ageMs(cache, now) <= REFRESH_AFTER_MS) return false;
  const last = Date.parse(cache?.lastAttemptAt ?? '');
  return !(Number.isFinite(last) && now - last < RETRY_AFTER_MS);
}

function refreshRunning(dir, now) {
  try { return now - fs.statSync(path.join(dir, 'refresh.lock')).mtimeMs < RETRY_AFTER_MS; }
  catch { return false; }
}

function startBackgroundRefresh(env) {
  const child = spawn(process.execPath, [path.join(pluginRoot(), 'bin', 'qaid.mjs'), 'refresh'], {
    env, detached: true, stdio: 'ignore', windowsHide: true,
  });
  child.on('error', () => {});
  child.unref();
}

const statePath = (dir) => path.join(dir, 'statusline-state.json');

export async function renderStatusline({ env = process.env, stdinText = '', now = Date.now() } = {}) {
  const dir = stateDir(env);
  const auto = autoChecks(env);
  const cache = loadQuota(dir);
  if (auto && shouldRefresh(cache, now) && !refreshRunning(dir, now)) startBackgroundRefresh(env);
  const ours = auto ? statusSegment(cache, now, { color: true }) : 'AG checks off';
  const original = readJson(statePath(dir))?.original;
  if (!original?.command || isQaidStatusline(original.command, env)) return ours;
  const r = await runShell(original.command, { input: stdinText, timeoutMs: 1500, env });
  const theirs = r.stdout.split(/\r?\n/)[0].trim();
  return theirs ? `${theirs} │ ${ours}` : ours;
}

function readSettings(file) {
  const raw = readText(file);
  if (raw == null || !raw.trim()) return { raw, settings: {} };
  try {
    const parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return { raw, settings: parsed };
  } catch { /* fall through */ }
  return { raw, settings: null };
}

const invalid = (file) => ({ ok: false, message: `${file} is not valid JSON, so it was left unchanged. Fix it, then run this again.` });

export function installStatusline({ env = process.env } = {}) {
  const dir = stateDir(env);
  const file = path.join(claudeConfigDir(env), 'settings.json');
  const { raw, settings } = readSettings(file);
  if (!settings) return invalid(file);
  installLauncher(dir, pluginRoot());
  const command = launcherCommand(dir, 'statusline');
  const current = settings.statusLine;
  if (current?.command === command) return { ok: true, message: 'The Qaid status line is already installed.' };
  const previous = isQaidStatusline(current?.command, env) ? (readJson(statePath(dir))?.original ?? null) : (current ?? null);
  if (raw != null) backupText(dir, 'settings.json', raw);
  writeJsonAtomic(statePath(dir), { schemaVersion: 1, original: previous });
  settings.statusLine = { type: 'command', command, padding: previous?.padding ?? 0 };
  writeJsonAtomic(file, settings);
  return {
    ok: true,
    message: previous
      ? 'Installed. Your existing status line still shows first, followed by Antigravity quota.'
      : 'Installed. Antigravity quota now shows in the status line.',
  };
}

export function uninstallStatusline({ env = process.env } = {}) {
  const dir = stateDir(env);
  const file = path.join(claudeConfigDir(env), 'settings.json');
  const { raw, settings } = readSettings(file);
  if (!settings) return invalid(file);
  if (!isQaidStatusline(settings.statusLine?.command, env)) {
    return { ok: false, message: "The current status line is not Qaid's, so it was left unchanged." };
  }
  backupText(dir, 'settings.json', raw);
  const original = readJson(statePath(dir))?.original ?? null;
  if (original) settings.statusLine = original;
  else delete settings.statusLine;
  writeJsonAtomic(file, settings);
  fs.rmSync(statePath(dir), { force: true });
  return { ok: true, message: original ? 'Removed. Your previous status line is back.' : 'Removed.' };
}
