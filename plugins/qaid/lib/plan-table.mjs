import { route } from './router.mjs';
import { estimate } from './ledger.mjs';
import { pct, statusSegment } from './format.mjs';

/**
 * The routing table Claude shows before a run. Tasks are routed in order against a quota that
 * the run itself spends, so a group that drops below its reserve hands later tasks to the other group.
 */
export function planTable({ tasks, routing, models, quota, ledger }) {
  const groups = structuredClone(quota?.groups ?? []);
  const live = { ...quota, groups };
  const spend = (key, amount) => {
    const g = groups.find((x) => x.key === key);
    if (g?.h5?.remaining != null && amount != null) g.h5.remaining = Math.max(0, g.h5.remaining - amount);
  };
  const reviewer = route({ kind: 'review' }, { routing, models, quota: live });
  const reviewerEst = reviewer.model ? estimate(ledger, reviewer.model, null, 'reviewer') : null;
  const rows = tasks.map((task) => {
    const r = route(task, { routing, models, quota: live });
    const est = r.model ? estimate(ledger, r.model, task.size ?? 'M') : null;
    if (r.model) spend(r.group, est);
    if (reviewer.model) spend(reviewer.group, reviewerEst);
    return { id: task.id, title: task.title ?? '', size: task.size ?? 'M', risk: task.risk ?? 'low', model: r.model ?? 'Claude subagent', group: r.group ?? null, est, skipped: r.skipped };
  });
  return { rows, reviewer: reviewer.model, reviewerGroup: reviewer.group ?? null, reviewerEst, projected: new Map(groups.map((g) => [g.key, g.h5?.remaining ?? null])) };
}

export function formatPlanTable(table, quota) {
  const label = (key) => quota?.groups?.find((g) => g.key === key)?.label ?? '-';
  const lines = [`${'#'.padEnd(6)}${'Task'.padEnd(28)}${'Size'.padEnd(6)}${'Risk'.padEnd(6)}${'Model'.padEnd(30)}${'Est'.padEnd(6)}Group`];
  for (const r of table.rows) {
    const est = r.est == null ? '~?' : `~${pct(r.est)}`;
    lines.push(`${r.id.padEnd(6)}${r.title.slice(0, 26).padEnd(28)}${r.size.padEnd(6)}${r.risk.padEnd(6)}${r.model.padEnd(30)}${est.padEnd(6)}${label(r.group)}`);
  }
  const reviewerCost = table.reviewerEst == null ? '' : ` ~${pct(table.reviewerEst)} per task (${label(table.reviewerGroup)})`;
  lines.push(`Reviewer: ${table.reviewer ? `${table.reviewer}${reviewerCost}` : 'none available (Claude reviews alone)'}`);
  const skipped = new Set();
  for (const r of table.rows) for (const sk of r.skipped ?? []) skipped.add(`skipped ${sk.id}: ${sk.reason}`);
  for (const line of skipped) lines.push(`  ${line}`);
  lines.push(`Quota now: ${statusSegment(quota, Date.now(), { color: false }).replace(/^AG /, '')}`);
  const projected = [...table.projected].filter(([, v]) => v != null).map(([key, v]) => `${label(key)} 5h ${pct(v)}`);
  const unknown = table.rows.some((r) => r.est == null) || (table.reviewer && table.reviewerEst == null);
  if (projected.length) lines.push(`Projected after the run: ${projected.join(' | ')}${unknown ? ' (tasks marked ~? have no estimate yet)' : ''}`);
  return lines.join('\n');
}
