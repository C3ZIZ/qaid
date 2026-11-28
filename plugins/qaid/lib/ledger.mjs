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
export function estimate(records, model, size, role = 'implementer') {
  const used = records
    .filter((r) => (r.role ?? 'implementer') === role && r.phase !== 'fix' && r.model === model && (size == null || r.size === size))
    .filter((r) => !r.overlap && typeof r.used5h === 'number' && r.used5h >= 0)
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
  // One attempt per task and model. A Claude fix later on the same task means it did not pass the first time.
  lines.push('First-pass review rate');
  const fixed = new Set(tasks.filter((r) => r.phase === 'fix').map((r) => r.task));
  const attempts = new Map();
  for (const r of tasks.filter((x) => x.phase !== 'fix')) attempts.set(`${r.task}\t${r.model}`, r);
  for (const model of [...new Set([...attempts.values()].map((r) => r.model))]) {
    const mine = [...attempts.values()].filter((r) => r.model === model);
    const first = mine.filter((r) => r.status === 'ready' && (r.rounds ?? 0) === 0 && !fixed.has(r.task)).length;
    lines.push(`  ${model}: ${first} of ${mine.length} passed review on the first try`);
  }
  return lines;
}

const alive = (pid) => {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
};

/** A marker for a running dispatch, so costs measured while another dispatch ran are flagged as overlapping. */
export function startRun(dir) {
  const runDir = path.join(dir, 'running');
  fs.mkdirSync(runDir, { recursive: true });
  for (const name of fs.readdirSync(runDir)) {
    const marker = readMarker(path.join(runDir, name));
    if (marker && !alive(marker.pid)) fs.rmSync(path.join(runDir, name), { force: true });
  }
  const others = fs.readdirSync(runDir);
  const file = path.join(runDir, `${process.pid}-${Date.now()}.json`);
  fs.writeFileSync(file, JSON.stringify({ pid: process.pid, start: new Date().toISOString() }));
  return { file, overlapped: others.length > 0 };
}

/** Remove the marker. True when another dispatch ran during this one. */
export function endRun(run) {
  fs.rmSync(run.file, { force: true });
  return run.overlapped || fs.readdirSync(path.dirname(run.file)).length > 0;
}

function readMarker(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}
