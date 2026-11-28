// Talks to the real agy. Skipped unless QAID_LIVE=1. Costs no model tokens.
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveAgy, agyVersion, compareVersions, MIN_AGY_VERSION } from '../plugins/qaid/lib/locate.mjs';
import { readUsage } from '../plugins/qaid/lib/quota.mjs';

const live = process.env.QAID_LIVE === '1';

test('the real agy is current and its /usage output still parses', { skip: !live }, async () => {
  const agy = resolveAgy();
  assert.ok(agy, 'agy is installed');
  assert.ok(compareVersions(await agyVersion(agy), MIN_AGY_VERSION) >= 0);
  const usage = await readUsage(agy);
  assert.ok(usage.status === 'ok' || usage.status === 'api-key', usage.error);
  if (usage.status === 'ok') {
    assert.ok(usage.groups.length >= 1);
    for (const g of usage.groups) assert.ok(g.h5 && g.weekly, `${g.label} has both windows`);
  }
});
