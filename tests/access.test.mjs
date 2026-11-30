import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox, qaid, agyCalls } from './helpers.mjs';
import { authKind, autoChecks, checkMode, setAutoChecks } from '../plugins/qaid/lib/access.mjs';

const cliSettings = (s, obj) => {
  const dir = path.join(s.home, '.gemini', 'antigravity-cli');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(obj));
};

test('the sign-in type comes from the CLI settings and environment, without running agy', (t) => {
  const s = sandbox({ GEMINI_API_KEY: undefined, AGY_ADC_AUTH: undefined }); t.after(s.cleanup);
  assert.equal(authKind(s.env), 'account');
  cliSettings(s, { modelProvider: 'gemini' });
  assert.equal(authKind(s.env), 'account', 'the provider setting alone does nothing without the key');
  assert.equal(authKind({ ...s.env, GEMINI_API_KEY: 'k' }), 'api-key');
  assert.equal(authKind({ ...s.env, AGY_ADC_AUTH: 'true' }), 'cloud');
  assert.deepEqual(agyCalls(s.logFile), []);
});

test('automatic agy checks are off until the user turns them on', (t) => {
  const s = sandbox({ QAID_AUTO_CHECKS: undefined }); t.after(s.cleanup);
  fs.rmSync(path.join(s.stateDir, 'config.json'), { force: true });
  assert.equal(autoChecks(s.env), false);
  setAutoChecks(s.env, true);
  assert.equal(autoChecks(s.env), true);
  setAutoChecks(s.env, false);
  assert.equal(autoChecks(s.env), false);
});

test('api mode needs an API key or a Google Cloud sign-in; handoff and full are always allowed', (t) => {
  const s = sandbox({ GEMINI_API_KEY: undefined, AGY_ADC_AUTH: undefined }); t.after(s.cleanup);
  assert.equal(checkMode('api', s.env).ok, false);
  assert.match(checkMode('api', s.env).error, /GEMINI_API_KEY/);
  assert.equal(checkMode('api', { ...s.env, AGY_ADC_AUTH: 'true' }).ok, true);
  assert.equal(checkMode('handoff', s.env).ok, true);
  assert.equal(checkMode('full', s.env).ok, true);
  assert.equal(checkMode('turbo', s.env).ok, false);
  assert.equal(checkMode(undefined, s.env).ok, false);
});

test('qaid access shows the sign-in and turns automatic checks on and off', (t) => {
  const s = sandbox({ GEMINI_API_KEY: undefined, AGY_ADC_AUTH: undefined }); t.after(s.cleanup);
  fs.rmSync(path.join(s.stateDir, 'config.json'), { force: true });
  const shown = qaid(['access', '--json'], { env: s.env });
  assert.deepEqual(JSON.parse(shown.stdout), { auth: 'account', autoChecks: false, modes: ['handoff', 'full'] });
  assert.equal(qaid(['access', 'auto-checks', 'on'], { env: s.env }).code, 0);
  assert.equal(JSON.parse(qaid(['access', '--json'], { env: s.env }).stdout).autoChecks, true);
  assert.equal(qaid(['access', 'auto-checks', 'maybe'], { env: s.env }).code, 64);
  assert.deepEqual(agyCalls(s.logFile), []);
});
