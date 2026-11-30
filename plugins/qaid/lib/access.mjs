import path from 'node:path';
import { homeDir, stateDir } from './platform.mjs';
import { readJson, writeJsonAtomic } from './state.mjs';

/**
 * How Qaid may use Antigravity. Google's terms do not allow a third-party agent such as
 * Claude Code to drive agy under a personal Google sign-in, so each run names one of:
 *   api      Qaid drives agy, only with a Gemini API key or a Google Cloud sign-in
 *   handoff  Qaid prepares the task and checks the result; the user runs Antigravity
 *   full     Qaid drives agy under any sign-in; the user accepted the risk for this run
 */
export const MODES = ['api', 'handoff', 'full'];

const configFile = (env) => path.join(stateDir(env), 'config.json');

/** 'api-key', 'cloud' or 'account', from the files and variables agy itself reads. Never runs agy. */
export function authKind(env = process.env) {
  if (String(env.AGY_ADC_AUTH ?? '').toLowerCase() === 'true') return 'cloud';
  const settings = readJson(path.join(homeDir(env), '.gemini', 'antigravity-cli', 'settings.json'), {}) ?? {};
  if (settings.modelProvider === 'gemini' && String(env.GEMINI_API_KEY ?? '').trim()) return 'api-key';
  return 'account';
}

/** Whether Qaid may run agy on its own (quota, model list, skill check). Off unless the user turned it on. */
export function autoChecks(env = process.env) {
  return readJson(configFile(env), {})?.autoChecks === true;
}

export function setAutoChecks(env, on) {
  const current = readJson(configFile(env), {});
  const config = current && typeof current === 'object' && !Array.isArray(current) ? current : {};
  writeJsonAtomic(configFile(env), { ...config, autoChecks: Boolean(on) });
}

export function availableModes(env = process.env) {
  return authKind(env) === 'account' ? ['handoff', 'full'] : MODES;
}

export function checkMode(mode, env = process.env) {
  if (!MODES.includes(mode)) return { ok: false, error: `--mode must be one of ${MODES.join(', ')}; ask the user which one to use for this run` };
  if (mode === 'api' && authKind(env) === 'account') {
    return {
      ok: false,
      error: 'api mode needs Antigravity connected with a Gemini API key (set "modelProvider": "gemini" in ~/.gemini/antigravity-cli/settings.json and export GEMINI_API_KEY) or a Google Cloud sign-in (AGY_ADC_AUTH=true). Ask the user to pick handoff or full instead',
    };
  }
  return { ok: true };
}
