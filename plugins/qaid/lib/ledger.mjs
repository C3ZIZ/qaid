import fs from 'node:fs';
import path from 'node:path';

const file = (dir) => path.join(dir, 'ledger.jsonl');

export function appendLedger(dir, record) {
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(file(dir), `${JSON.stringify({ at: new Date().toISOString(), ...record })}\n`);
}

export function readLedger(dir) {
  let text = '';
  try { text = fs.readFileSync(file(dir), 'utf8'); } catch { return []; }
  return text.split('\n').filter(Boolean).flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
}

/** Median 5-hour quota a model used for tasks of a size, once there are 3 clean records. Overlapping runs are left out. */
export function estimate(records, model, size) {
  const used = records
    .filter((r) => r.model === model && r.size === size && !r.overlap && typeof r.used5h === 'number' && r.used5h >= 0)
    .map((r) => r.used5h)
    .sort((a, b) => a - b);
  if (used.length < 3) return null;
  const mid = Math.floor(used.length / 2);
  return used.length % 2 ? used[mid] : (used[mid - 1] + used[mid]) / 2;
}

const share = (x) => (typeof x === 'number' ? `${Math.round(x * 100)}%` : '?');

/** Lines for /qaid:usage: recent tasks, typical cost per model and size, and first-pass review rates. */
export function ledgerSummary(records, { limit = 8 } = {}) {
  const tasks = records.filter((r) => r.role !== 'reviewer' && r.model);
  if (!tasks.length) return [];
  const lines = ['Recent tasks'];
  for (const r of tasks.slice(-limit)) {
    lines.push(`  ${String(r.task ?? '?').padEnd(12)} ${String(r.model).padEnd(28)} ${String(r.size ?? '?').padEnd(2)} ${String(r.status ?? '?').padEnd(13)} ${r.rounds ?? 0} rounds  ${share(r.used5h)}`);
  }
  const pairs = [...new Set(tasks.map((r) => `${r.model}\t${r.size ?? 'M'}`))];
  const typical = pairs.map((p) => {
    const [model, size] = p.split('\t');
    const est = estimate(records, model, size);
    const n = tasks.filter((r) => r.model === model && (r.size ?? 'M') === size).length;
    return est == null ? null : `  ${model} (${size}): ~${share(est)} of its 5-hour quota per task (${n} tasks)`;
  }).filter(Boolean);
  if (typical.length) lines.push('Typical cost (median of at least 3 tasks)', ...typical);
  lines.push('First-pass review rate');
  for (const model of [...new Set(tasks.map((r) => r.model))]) {
    const mine = tasks.filter((r) => r.model === model);
    const first = mine.filter((r) => r.status === 'ready' && (r.rounds ?? 0) === 0).length;
    lines.push(`  ${model}: ${first} of ${mine.length} passed review on the first try`);
  }
  return lines;
}
