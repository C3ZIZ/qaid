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
