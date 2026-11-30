import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const pluginDir = path.join(root, 'plugins', 'qaid');
export const qaidBin = path.join(pluginDir, 'bin', 'qaid.mjs');
export const fakeAgy = path.join(root, 'tests', 'fixtures', 'fake-agy.mjs');

/** The version in the plugin manifest; it changes with every release. */
export const pluginVersion = () => JSON.parse(fs.readFileSync(path.join(pluginDir, '.claude-plugin', 'plugin.json'), 'utf8')).version;

/** A throwaway home folder with the fake agy wired in. Keys set to undefined are removed. */
export function sandbox(extraEnv = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'qaid-'));
  const logFile = path.join(home, 'agy-calls.log');
  const env = {
    ...process.env,
    QAID_FAKE_HOME: home,
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    QAID_HOME: path.join(home, '.claude', 'qaid'),
    LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
    QAID_AGY_CMD: JSON.stringify([process.execPath, fakeAgy]),
    FAKE_AGY_MODE: 'account',
    FAKE_AGY_LOG: logFile,
    ...extraEnv,
  };
  for (const [key, value] of Object.entries(env)) if (value === undefined) delete env[key];
  // Most suites test the automatic agy checks, so a sandbox starts with them turned on.
  const state = env.QAID_HOME ?? path.join(env.CLAUDE_CONFIG_DIR ?? path.join(home, '.claude'), 'qaid');
  fs.mkdirSync(state, { recursive: true });
  fs.writeFileSync(path.join(state, 'config.json'), JSON.stringify({ autoChecks: true }));
  return {
    home,
    env,
    logFile,
    stateDir: env.QAID_HOME,
    configDir: env.CLAUDE_CONFIG_DIR,
    cleanup: () => fs.rmSync(home, { recursive: true, force: true }),
  };
}

export function qaid(args, { env, input } = {}) {
  // A stuck run is killed outright, so it fails fast instead of holding the suite for minutes.
  const r = spawnSync(process.execPath, [qaidBin, ...args], { env, input, encoding: 'utf8', timeout: 20_000, killSignal: 'SIGKILL' });
  return { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

export function agyCalls(logFile) {
  if (!fs.existsSync(logFile)) return [];
  return fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

export async function waitFor(fn, timeoutMs = 5000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return fn();
}
