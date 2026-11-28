import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox, qaid, root } from './helpers.mjs';
import { planTable, formatPlanTable } from '../plugins/qaid/lib/plan-table.mjs';
import { ledgerSummary } from '../plugins/qaid/lib/ledger.mjs';
import { parseModels } from '../plugins/qaid/lib/models.mjs';
import { parseUsage } from '../plugins/qaid/lib/quota.mjs';
import { loadRouting } from '../plugins/qaid/lib/router.mjs';

const models = parseModels('gemini-4-hydrogen-high\tGemini 4 Hydrogen (High)\ngemini-4-hydrogen-medium\tGemini 4 Hydrogen (Medium)\ngemini-4-neon-high\tGemini 4 Neon (High)\ngemini-4-carbon-high\tGemini 4 Carbon (High)\nclaude-opus-5-5-high\tClaude Opus 5.5 (High)\n');
const quota = { groups: parseUsage(JSON.parse(fs.readFileSync(path.join(root, 'tests', 'fixtures', 'usage-account.json'), 'utf8'))) };
const tasks = [
  { id: 't1', title: 'Add config loader', size: 'S', risk: 'low' },
  { id: 't2', title: 'Rewrite retry logic', size: 'M', risk: 'high' },
  { id: 't3', title: 'Update docs', size: 'S', kind: 'docs' },
];

test('the routing table names a model, an estimate and a group for every task, and projects quota', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const ledger = [0.02, 0.02, 0.02].map((used5h) => ({ role: 'implementer', model: 'gemini-4-carbon-high', size: 'M', used5h }));
  const table = planTable({ tasks, routing: loadRouting(s.env), models, quota, ledger });
  assert.deepEqual(table.rows.map((r) => [r.id, r.model, r.group]), [
    ['t1', 'gemini-4-hydrogen-high', 'gemini'],
    ['t2', 'gemini-4-carbon-high', 'gemini'],
    ['t3', 'gemini-4-hydrogen-medium', 'gemini'],
  ]);
  assert.equal(table.rows[1].est, 0.02);
  assert.equal(table.rows[0].est, null);
  assert.equal(table.reviewer, 'claude-opus-5-5-high');
  const text = formatPlanTable(table, quota);
  assert.match(text, /t2\s+Rewrite retry logic\s+M\s+high\s+gemini-4-carbon-high\s+~2%\s+Gemini/);
  assert.match(text, /t1 .*~\?/);
  assert.match(text, /Reviewer: claude-opus-5-5-high/);
  assert.match(text, /Projected after the run: Gemini 5h 97%/);
});

test('a task no Antigravity model can take is shown as a Claude subagent task', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const table = planTable({ tasks: [{ id: 'x', size: 'S' }], routing: loadRouting(s.env), models: [], quota, ledger: [] });
  assert.equal(table.rows[0].model, 'Claude subagent');
});

test('the ledger summary lists recent tasks, typical cost and first-pass review rates', () => {
  const records = [
    { role: 'implementer', task: 'a', model: 'm1', size: 'S', status: 'ready', rounds: 0, used5h: 0.01, at: '2026-11-28T10:00:00Z' },
    { role: 'implementer', task: 'b', model: 'm1', size: 'S', status: 'ready', rounds: 1, used5h: 0.03, at: '2026-11-28T11:00:00Z' },
    { role: 'implementer', task: 'c', model: 'm1', size: 'S', status: 'needs-claude', rounds: 2, used5h: 0.02, at: '2026-11-28T12:00:00Z' },
    { role: 'reviewer', task: 'c', model: 'r1', size: 'S', used5h: 0.05, at: '2026-11-28T12:01:00Z' },
  ];
  const text = ledgerSummary(records).join('\n');
  assert.match(text, /Recent tasks/);
  assert.match(text, /c\s+m1\s+S\s+needs-claude\s+2 rounds\s+2%/);
  assert.match(text, /m1 \(S\): ~2% of its 5-hour quota per task \(3 tasks\)/);
  assert.match(text, /m1: 1 of 3 passed review on the first try/);
  assert.deepEqual(ledgerSummary([]), []);
});

test('qaid plan-table prints the table, and usage includes the ledger', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  fs.writeFileSync(path.join(s.home, 'tasks.json'), JSON.stringify(tasks));
  const r = qaid(['plan-table', '--tasks', path.join(s.home, 'tasks.json')], { env: s.env });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Rewrite retry logic/);
  fs.mkdirSync(s.stateDir, { recursive: true });
  fs.writeFileSync(path.join(s.stateDir, 'ledger.jsonl'), `${JSON.stringify({ role: 'implementer', task: 'a', model: 'm1', size: 'S', status: 'ready', rounds: 0, used5h: 0.01, at: '2026-11-28T10:00:00Z' })}\n`);
  assert.match(qaid(['usage', '--refresh'], { env: s.env }).stdout, /Recent tasks/);
});

test('a session start warns when a model in the table retires within a week', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  fs.mkdirSync(s.stateDir, { recursive: true });
  const soon = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  fs.writeFileSync(path.join(s.stateDir, 'config.json'), JSON.stringify({ routing: { retires: { 'gemini-4-neon-high': soon } } }));
  const out = JSON.parse(qaid(['hook', 'session-start'], { env: s.env }).stdout);
  assert.match(out.systemMessage, new RegExp(`gemini-4-neon-high retires on ${soon}`));
});

test('first-pass rates count each task once and never treat a Claude fix as a first pass; reviews and fixes stay out of estimates', () => {
  const records = [
    { role: 'implementer', task: 'a', model: 'm1', size: 'M', status: 'ready', rounds: 0, used5h: 0.2 },
    { role: 'implementer', task: 'a', model: 'm1', size: 'M', status: 'ready', rounds: 0, used5h: 0.01, phase: 'fix' },
    { role: 'implementer', task: 'b', model: 'm1', size: 'M', status: 'ready', rounds: 0, used5h: 0.2 },
    { role: 'implementer', task: 'c', model: 'm0', size: 'M', status: 'moved-up', rounds: 2, used5h: null },
    { role: 'reviewer', task: 'b', model: 'm1', size: 'M', used5h: 0.01 },
    { role: 'reviewer', task: 'c', model: 'm1', size: 'M', used5h: 0.01 },
    { role: 'reviewer', task: 'd', model: 'm1', size: 'M', used5h: 0.01 },
  ];
  const text = ledgerSummary(records).join('\n');
  assert.match(text, /m1: 1 of 2 passed review on the first try/);
  assert.match(text, /m0: 0 of 1 passed review on the first try/);
  assert.doesNotMatch(text, /m1 \(M\): ~1%/, 'reviewer and fix runs are not implementer estimates');
});

test('the routing table spends the run as it goes: later tasks move when a group drops below its reserve', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const many = Array.from({ length: 8 }, (_, i) => ({ id: `h${i}`, size: 'M', risk: 'high' }));
  const ledger = [0.15, 0.15, 0.15].map((used5h) => ({ role: 'implementer', model: 'gemini-4-carbon-high', size: 'M', used5h }));
  const table = planTable({ tasks: many, routing: loadRouting(s.env), models, quota, ledger });
  assert.equal(table.rows[0].model, 'gemini-4-carbon-high');
  assert.equal(table.rows.at(-1).model, 'claude-opus-5-5-high');
  assert.ok(table.rows.at(-1).skipped.some((x) => /below the reserve/.test(x.reason)));
  assert.match(formatPlanTable(table, quota), /skipped gemini-4-carbon-high: Gemini 5-hour quota is below the reserve/);
});

test('the routing table estimates the reviewer from reviewer records', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const ledger = [0.01, 0.01, 0.01].map((used5h) => ({ role: 'reviewer', model: 'claude-opus-5-5-high', size: 'S', used5h }));
  const table = planTable({ tasks: [tasks[0]], routing: loadRouting(s.env), models, quota, ledger });
  const text = formatPlanTable(table, quota);
  assert.match(text, /Reviewer: claude-opus-5-5-high ~1% per task \(Claude\+GPT\)/);
  assert.match(text, /~\? have no estimate/, 't1 has no estimate yet, so the footnote shows');
});
