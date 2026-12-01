import fs from 'node:fs';
import path from 'node:path';
import { homeDir, stateDir, claudeConfigDir } from './platform.mjs';
import { resolveAgy, agyVersion, compareVersions, MIN_AGY_VERSION } from './locate.mjs';
import { readUsage, recordQuota } from './quota.mjs';
import { loadConfig } from './refresh.mjs';
import { readJson } from './state.mjs';
import { isQaidStatusline } from './statusline.mjs';
import { collectSources } from './sources.mjs';
import { desiredEntries, skillsJsonPath, loadSyncState } from './agy-config.mjs';
import { authKind, autoChecks, availableModes } from './access.mjs';

export function findApp({ env = process.env, platform = process.platform, exists = fs.existsSync } = {}) {
  const home = homeDir(env);
  let paths = [];
  if (platform === 'darwin') paths = ['/Applications/Antigravity.app', path.posix.join(home, 'Applications', 'Antigravity.app')];
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA || path.win32.join(home, 'AppData', 'Local');
    paths = [path.win32.join(local, 'Programs', 'Antigravity', 'Antigravity.exe')];
  }
  return paths.find((p) => exists(p)) ?? null;
}

export function findIdeExtensions({ env = process.env } = {}) {
  const home = homeDir(env);
  const found = [];
  for (const base of ['.vscode', '.vscode-insiders']) {
    let names = [];
    try { names = fs.readdirSync(path.join(home, base, 'extensions')); } catch { /* none */ }
    for (const name of names) {
      if (name.toLowerCase().startsWith('google.google-antigravity-')) found.push(path.join(home, base, 'extensions', name));
    }
  }
  return found;
}

export async function runDoctor({ env = process.env } = {}) {
  const checks = [];
  const add = (check) => checks.push({ fix: null, ...check });

  const nodeMajor = Number(process.versions.node.split('.')[0]);
  add({ id: 'node', ok: nodeMajor >= 20, blocking: true, detail: `Node.js ${process.versions.node}`, fix: nodeMajor >= 20 ? null : 'node' });

  const dir = stateDir(env);
  let writable = true;
  try { fs.mkdirSync(dir, { recursive: true }); fs.accessSync(dir, fs.constants.W_OK); } catch { writable = false; }
  add({ id: 'state', ok: writable, blocking: true, detail: `State folder ${dir}`, fix: writable ? null : `Make ${dir} a writable folder` });

  const agy = resolveAgy({ env, config: loadConfig(env) });
  add({
    id: 'agy', ok: Boolean(agy), blocking: true,
    detail: agy ? `Antigravity CLI: ${agy.command.join(' ')} (${agy.source})` : 'Antigravity CLI not found',
    fix: agy ? null : 'install-agy',
  });

  if (agy) {
    const version = await agyVersion(agy, { env });
    const current = Boolean(version) && compareVersions(version, MIN_AGY_VERSION) >= 0;
    add({ id: 'agy-version', ok: current, blocking: true, detail: `agy version ${version ?? 'unknown'} (needs ${MIN_AGY_VERSION} or newer)`, fix: current ? null : 'update-agy' });

    const usage = autoChecks(env) ? await readUsage(agy, { timeoutMs: 30_000, cwd: writable ? dir : undefined, env }) : null;
    if (usage && writable) recordQuota(dir, usage);
    if (!usage) add({ id: 'quota', ok: true, blocking: false, detail: 'Quota: not read, because automatic checks are off. Type /usage in Antigravity to see it' });
    else if (usage.status === 'ok') add({ id: 'quota', ok: true, blocking: false, detail: 'Signed in; quota readable' });
    else if (usage.status === 'api-key') add({ id: 'quota', ok: true, blocking: false, detail: 'Connected with a Gemini API key: there is no account quota, so usage tracking shows tokens only' });
    else add({ id: 'quota', ok: false, blocking: true, detail: `Quota could not be read: ${usage.error}`, fix: 'sign-in' });
  }

  const auth = authKind(env);
  const sign = { 'api-key': 'a Gemini API key', cloud: 'a Google Cloud sign-in', account: 'a personal Google sign-in' }[auth];
  add({
    id: 'access', ok: true, blocking: false,
    detail: `Sign-in: ${sign}; run modes ${availableModes(env).join(', ')}. Automatic checks: ${autoChecks(env) ? 'on' : 'off'}`,
    fix: auth === 'account' ? "Under a personal sign-in, full mode is at your own risk: Google's terms don't permit third-party tools like this on personal plans. Connect a Gemini API key for api mode, or use handoff mode" : null,
  });

  const app = findApp({ env });
  add({ id: 'app', ok: true, blocking: false, detail: app ? `Antigravity App: ${app}` : 'Antigravity App: not installed (optional)' });
  const extensions = findIdeExtensions({ env });
  add({ id: 'ide', ok: true, blocking: false, detail: extensions.length ? `IDE extension: ${extensions.map((p) => path.basename(p)).join(', ')}` : 'IDE extension: not installed (optional)' });

  const desired = desiredEntries(collectSources({ env }), env);
  const listed = (readJson(skillsJsonPath(env), {})?.entries ?? []).map((e) => e?.path);
  const shared = loadSyncState(env).shared && desired.length > 0 && desired.every((p) => listed.includes(p));
  add({ id: 'skills', ok: true, blocking: false, detail: shared ? `Skills: Antigravity reads ${desired.length} Claude folders in place` : 'Skills: not shared with Antigravity yet (run /qaid:setup)' });

  const settings = readJson(path.join(claudeConfigDir(env), 'settings.json'), {}) ?? {};
  const statusline = isQaidStatusline(settings.statusLine?.command, env);
  add({ id: 'statusline', ok: true, blocking: false, detail: statusline ? 'Status line: installed' : 'Status line: not installed (run /qaid:statusline)' });

  return { ok: checks.every((c) => c.ok || !c.blocking), checks };
}

const FIXES = {
  node: 'Install Node.js 20 or newer from https://nodejs.org',
  'install-agy': 'Install it with: qaid install-agy (it asks before running the official installer)',
  'update-agy': 'Update it with: qaid update-agy',
  'sign-in': 'Sign in: run agy once in a terminal and finish the browser sign-in',
};

export function formatDoctor(report) {
  const lines = report.checks.map((c) => {
    const mark = c.ok ? '✓' : (c.blocking ? '✗' : '!');
    return `${mark} ${c.detail}${c.fix ? `\n    → ${FIXES[c.fix] ?? c.fix}` : ''}`;
  });
  lines.push(report.ok ? 'Ready.' : 'Not ready: fix the items marked ✗.');
  return lines.join('\n');
}
