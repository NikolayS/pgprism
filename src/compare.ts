import { analyzePlan } from './diagnostics';
import type { Diagnostic, PlanAnalysis, PlanNode } from './types';
import { formatBlocks, formatCount, formatMs } from './units';

export type ComparisonSide = 'before' | 'after';
export interface ComparisonSample {
  count: number;
  shapeCount: number;
  representativeShapeCount: number;
  /** Upper middle by execution time when all runs have timings. */
  representative: PlanAnalysis;
  time?: { min: number; median: number; max: number };
  differentRows: boolean;
  mixedCoverage: boolean;
  /** Undefined when no run reports any block reads or writes. */
  ioTiming?: boolean;
  /** Schema qualification seen on relation nodes across the sample. */
  qualification?: 'qualified' | 'unqualified' | 'mixed';
}
export interface ComparisonMetric {
  label: string;
  unit: 'ms' | 'blocks' | 'rows' | 'cost' | 'percent';
  before?: number;
  after?: number;
  changePercent?: number;
}
export interface ConditionChange {
  label: string;
  before?: string;
  after?: string;
}
export interface NodeMatch {
  before: PlanNode;
  after: PlanNode;
  metrics: ComparisonMetric[];
}
export interface NodeChange {
  conditions?: ConditionChange[];
  reason: 'added' | 'removed' | 'moved' | 'conditions' | 'access';
  before?: PlanNode;
  after?: PlanNode;
}
export interface PlanComparison {
  before: ComparisonSample;
  after: ComparisonSample;
  metrics: ComparisonMetric[];
  timing: 'unavailable' | 'observed' | 'overlap' | 'lower' | 'higher';
  summary: string;
  warnings: string[];
  changes: NodeChange[];
  matches: NodeMatch[];
  comparable: boolean;
  structureComparable: boolean;
  persistent: { before: Diagnostic; after: Diagnostic }[];
  /** Findings only seen before. Unmatched nodes may also account for these differences. */
  resolved: Diagnostic[];
  introduced: Diagnostic[];
}

function coverage({ parsed: p }: PlanAnalysis) {
  return [p.isAnalyze, p.hasTiming, p.hasCosts, p.plan.planRows !== undefined,
    p.hasBuffers, !!p.plan.buffersRecorded, p.executionTimeMs !== undefined].join(',');
}

// Ordered operators and access paths, independent of counters and predicates.
function shape(node: PlanNode): unknown[] {
  return [node.displayTitle, node.subplanName, node.plans.map(shape)];
}

function sample(input: unknown, side: string): ComparisonSample {
  // FORMAT JSON is itself an array. Require an explicit wrapper for repeated runs.
  const runs = input && typeof input === 'object' && 'runs' in input ? input.runs : [input];
  if (!Array.isArray(runs) || !runs.length) throw new Error('Provide at least one plan per side.');
  const plans = runs.map((run, i) => {
    try {
      return analyzePlan(run);
    } catch (err) {
      throw new Error(`${side} run ${i + 1}: ${err instanceof Error ? err.message : err}`);
    }
  });
  let qualification: ComparisonSample['qualification'];
  function inspect(n: PlanNode) {
    // TEXT places the worktable name in relationName. Recursive worktables
    // and named tuplestores have no schema even with VERBOSE enabled.
    if (n.relationName && !['WorkTable Scan', 'Named Tuplestore Scan', 'Table Function Scan'].includes(n.nodeType)) {
      const current = n.schema ? 'qualified' : 'unqualified';
      qualification = qualification && qualification !== current ? 'mixed' : current;
    }
    n.plans.forEach(inspect);
  }
  plans.forEach(p => inspect(p.parsed.plan));
  const count = plans.length;
  // TEXT can omit I/O timings on a fully cached run. Only compare
  // instrumentation where a read or write was actually reported.
  const io = plans.filter(({ parsed: { plan: n } }) =>
    Object.values(n.buffers).some(group => group.read || group.written));
  const ioTiming = io.length ? !!io[0]!.parsed.plan.ioTimings : undefined;
  const mixedCoverage = plans.some(a => coverage(a) !== coverage(plans[0]!)) ||
    io.some(a => !!a.parsed.plan.ioTimings !== ioTiming);
  const differentRows = plans.some(a => a.parsed.plan.actualRows !== plans[0]!.parsed.plan.actualRows);
  const ms = (a: PlanAnalysis) => a.parsed.executionTimeMs!;
  const timed = plans.every(a => a.parsed.isAnalyze && Number.isFinite(ms(a)));
  if (timed) plans.sort((a, b) => ms(a) - ms(b));
  const i = Math.floor(count / 2);
  const middle = plans[i]!;
  const time = timed ? {
    min: ms(plans[0]!),
    median: (ms(middle) + ms(plans[Math.floor((count - 1) / 2)]!)) / 2,
    max: ms(plans[count - 1]!),
  } : undefined;

  // Among tied observations prefer the most frequent shape across all runs.
  // Use parsed values as a final tie-break so paste order cannot change counters.
  const counts = new Map<string, number>();
  const candidates = plans.map(plan => {
    const key = JSON.stringify(shape(plan.parsed.plan));
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return { plan, key };
  }).filter(({ plan }) => !timed || ms(plan) === ms(middle));
  const chosen = candidates.reduce((a, b) => {
    const frequency = counts.get(a.key)! - counts.get(b.key)!;
    if (frequency) return frequency > 0 ? a : b;
    if (a.key !== b.key) return a.key < b.key ? a : b;
    return JSON.stringify(a.plan.parsed) < JSON.stringify(b.plan.parsed) ? a : b;
  });
  return { count, representative: chosen.plan, shapeCount: counts.size,
    representativeShapeCount: counts.get(chosen.key)!, differentRows, mixedCoverage, ioTiming, qualification, time };
}

function visits(n: PlanNode) {
  return n.buffersRecorded ? n.buffers.shared.hit + n.buffers.shared.read : undefined;
}

function metricList() {
  const rows: ComparisonMetric[] = [];
  function add(label: string, unit: ComparisonMetric['unit'], a?: number, b?: number) {
    if (a === undefined && b === undefined) return;
    rows.push({ label, unit, before: a, after: b,
      changePercent: unit !== 'percent' && a && b !== undefined ? (b - a) / a * 100 : undefined });
  }
  return { rows, add };
}

function nodeMetrics(a: PlanNode, b: PlanNode) {
  const { rows, add } = metricList();
  const time = (n: PlanNode) => !n.neverExecuted && n.actualTotalTime !== undefined && n.actualLoops !== undefined
    ? n.inclusiveTimeMs : undefined;
  // EXPLAIN reports rounded per-loop averages. A printed zero across
  // repeated executions can hide real output, so a −100% delta is unsafe.
  function total(n: PlanNode) {
    if (n.neverExecuted || n.actualRows === undefined || n.actualLoops === undefined) return;
    if (n.actualLoops > 1 && n.actualRows === 0) return;
    return Math.round(n.totalActualRows);
  }
  const repeated = (a.actualLoops ?? 0) > 1 || (b.actualLoops ?? 0) > 1;
  add('Subtree time', 'ms', time(a), time(b));
  add('Shared visits', 'blocks', a.neverExecuted ? undefined : visits(a), b.neverExecuted ? undefined : visits(b));
  add(repeated ? 'Total rows (approx.)' : 'Total rows', 'rows', total(a), total(b));
  return rows;
}

function metrics(before: ComparisonSample, after: ComparisonSample): ComparisonMetric[] {
  const { rows, add } = metricList();
  const a = before.representative.parsed.plan;
  const b = after.representative.parsed.plan;
  add(before.count + after.count > 2 ? 'Median execution' : 'Execution', 'ms', before.time?.median, after.time?.median);
  const hitRate = (n: PlanNode) => {
    const total = visits(n);
    return total ? 100 * n.buffers.shared.hit / total : undefined;
  };
  add('Shared visits (hits + reads)', 'blocks', visits(a), visits(b));
  add('Shared hit rate', 'percent', hitRate(a), hitRate(b));
  add('Shared reads', 'blocks', a.buffersRecorded ? a.buffers.shared.read : undefined, b.buffersRecorded ? b.buffers.shared.read : undefined);
  for (const key of ['read', 'written'] as const) {
    add(`Temp ${key}`, 'blocks', a.buffersRecorded ? a.buffers.temp[key] : undefined, b.buffersRecorded ? b.buffers.temp[key] : undefined);
  }
  add('Rows returned', 'rows', a.actualRows, b.actualRows);
  add('Estimated cost', 'cost', a.totalCost, b.totalCost);
  return rows;
}

// Pair identical positions first. If the shape changed, only pair unique
// candidates. A join reorder should never turn a scan of t into a scan of u.
function positions(root: PlanNode) {
  const result = new Map<string, PlanNode>();
  function visit(n: PlanNode, path: string) {
    result.set(path, n);
    n.plans.forEach((c, i) => visit(c, `${path}.${i}`));
  }
  visit(root, '0');
  return result;
}

// Match a strategy change only for joins of two identifiable base scans.
// Preserve order for non-inner joins. Never infer a match from estimates.
function joinInput(n: PlanNode): string | undefined {
  if (n.relationName && n.nodeType.endsWith('Scan')) return identity(n);
  if (['Hash', 'Sort', 'Incremental Sort', 'Memoize', 'Materialize', 'Gather', 'Gather Merge'].includes(n.nodeType)
      && n.plans.length === 1) return joinInput(n.plans[0]!);
}

function identity(n: PlanNode): string {
  if (['Nested Loop', 'Hash Join', 'Merge Join'].includes(n.nodeType) && n.plans.length === 2) {
    const inputs = n.plans.map(joinInput);
    if (inputs.every(Boolean)) {
      const type = n.joinType ?? 'Inner';
      return JSON.stringify(['join', type, type === 'Inner' ? inputs.sort() : inputs, n.subplanName]);
    }
  }
  if (n.relationName && n.nodeType.endsWith('Scan')) {
    return JSON.stringify([n.schema, n.relationName, n.alias ?? n.relationName, n.subplanName]);
  }
  return JSON.stringify([n.displayTitle, n.subplanName]);
}

const conditionFields = {
  filter: 'Filter', joinFilter: 'Join Filter', indexCond: 'Index Cond', hashCond: 'Hash Cond',
  mergeCond: 'Merge Cond', recheckCond: 'Recheck Cond', oneTimeFilter: 'One-Time Filter',
  tidCond: 'TID Cond', windowDef: 'Window', runCondition: 'Run Condition', conflictFilter: 'Conflict Filter',
  orderBy: 'Order By', sortKey: 'Sort Key', presortedKey: 'Presorted Key', groupKey: 'Group Key',
  cacheKey: 'Cache Key', samplingMethod: 'Sampling Method', samplingParameters: 'Sampling Parameters',
  repeatableSeed: 'Repeatable Seed',
};

function conditionChanges(a: PlanNode, b: PlanNode): ConditionChange[] {
  const changes: ConditionChange[] = [];
  const text = (v?: string | string[]) => Array.isArray(v) ? v.join(', ') : v;
  for (const key of Object.keys(conditionFields) as (keyof typeof conditionFields)[]) {
    if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) {
      changes.push({ label: conditionFields[key], before: text(a[key]), after: text(b[key]) });
    }
  }
  return changes;
}

function uniquePositions(nodes: Map<string, PlanNode>) {
  const map = new Map<string, string | null>();
  for (const [path, n] of nodes) {
    const key = identity(n);
    map.set(key, map.has(key) ? null : path);
  }
  return map;
}

function diff(a: PlanAnalysis, b: PlanAnalysis, comparable: boolean) {
  const changes: NodeChange[] = [];
  const matches: NodeMatch[] = [];
  const matched = new Map<string, string>();
  const left = positions(a.parsed.plan);
  const right = positions(b.parsed.plan);
  const leftUnique = uniquePositions(left);
  const rightUnique = uniquePositions(right);
  for (const [path, before] of left) {
    const key = identity(before);
    let target = path;
    const atPath = right.get(path);
    if (!atPath || identity(atPath) !== key) {
      const unique = leftUnique.get(key) && rightUnique.get(key);
      if (!unique) {
        changes.push({ before, reason: 'removed' });
        continue;
      }
      target = unique;
    }
    const after = right.get(target)!;
    right.delete(target);
    matched.set(before.id, after.id);
    matches.push({ before, after, metrics: nodeMetrics(before, after) });
    const conditions = conditionChanges(before, after);
    if (before.displayTitle !== after.displayTitle) changes.push({ before, after, reason: 'access', conditions });
    else if (conditions.length) changes.push({ before, after, reason: 'conditions', conditions });
    else if (path !== target) changes.push({ before, after, reason: 'moved' });
  }
  for (const after of right.values()) changes.push({ after, reason: 'added' });
  // Missing instrumentation must never look like a fixed issue.
  const persistent: PlanComparison['persistent'] = [];
  if (!comparable) {
    return { changes, matches, persistent, resolved: [], introduced: [] };
  }
  const introduced = [...b.diagnostics];
  const resolved = a.diagnostics.filter(d => {
    const i = introduced.findIndex(e => e.nodeId === matched.get(d.nodeId) && e.code === d.code &&
      (d.code !== 'slow-trigger' || d.metric === e.metric));
    if (i < 0) return true;
    persistent.push({ before: d, after: introduced.splice(i, 1)[0]! });
    return false;
  });
  return { changes, matches, persistent, resolved, introduced };
}

export function comparePlans(beforeInput: unknown, afterInput: unknown): PlanComparison {
  const before = sample(beforeInput, 'Before');
  const after = sample(afterInput, 'After');
  const first = before.representative;
  const second = after.representative;
  const warnings: string[] = [];
  for (const [side, s] of [['Before', before], ['After', after]] as const) {
    if (s.shapeCount > 1) {
      warnings.push(`${side} has ${s.shapeCount} plan shapes. The displayed shape occurred in ${s.representativeShapeCount} of ${s.count} runs.`);
    }
  }
  if (before.differentRows || after.differentRows ||
      first.parsed.plan.actualRows !== undefined && second.parsed.plan.actualRows !== undefined &&
      first.parsed.plan.actualRows !== second.parsed.plan.actualRows) {
    warnings.push('Row counts differ. Check that the queries return the intended results.');
  }
  const rows = metrics(before, after);
  const hits = rows.find(m => m.unit === 'percent');
  if (hits?.before !== undefined && hits.after !== undefined && Math.abs(hits.before - hits.after) >= 20) {
    warnings.push('Shared hit rates differ by at least 20 percentage points. Cache state may affect timings.');
  }
  const structureComparable = before.qualification !== 'mixed' && after.qualification !== 'mixed' &&
    (!before.qualification || !after.qualification || before.qualification === after.qualification);
  if (!structureComparable) {
    warnings.push('Schema qualification differs. Use the same VERBOSE setting to compare nodes and findings.');
  }
  const sameIo = before.ioTiming === undefined || after.ioTiming === undefined || before.ioTiming === after.ioTiming;
  const comparable = structureComparable && sameIo && !before.mixedCoverage && !after.mixedCoverage &&
    coverage(first) === coverage(second);
  if (structureComparable && !comparable) warnings.push('Measurement coverage differs. Diagnostic changes are unavailable.');
  const a = before.time;
  const b = after.time;
  let timing: PlanComparison['timing'];
  let summary: string;
  if (!a || !b) {
    timing = 'unavailable';
    summary = 'Execution time unavailable for one or more runs.';
  } else if (before.shapeCount > 1 || after.shapeCount > 1) {
    timing = 'observed';
    summary = 'Plan shapes vary. Timings include different execution strategies.';
  } else if (before.count < 3 || after.count < 3) {
    timing = 'observed';
    summary = 'Observed timings only. Compare at least three runs per side to check for overlap.';
  } else if (a.max >= b.min && b.max >= a.min) {
    timing = 'overlap';
    summary = 'Timing ranges overlap. No clear difference.';
  } else {
    timing = b.max < a.min ? 'lower' : 'higher';
    summary = `Every after measurement was ${timing} than every before measurement.`;
  }
  const differences = structureComparable ? diff(first, second, comparable)
    : { changes: [], matches: [], persistent: [], resolved: [], introduced: [] };
  return { before, after, timing, summary, warnings, metrics: rows, comparable, structureComparable, ...differences };
}

export function formatMetric(row: ComparisonMetric, side: ComparisonSide): string {
  const n = row[side];
  if (n === undefined) return '—';
  if (row.unit === 'percent') return `${n.toFixed(1)}%`;
  return row.unit === 'ms' ? formatMs(n) : row.unit === 'blocks' ? formatBlocks(n) : formatCount(n);
}

export function formatChange(row: ComparisonMetric): string {
  const pct = row.changePercent;
  if (row.before === undefined || row.after === undefined) return '—';
  if (row.unit === 'percent') {
    const points = row.after - row.before;
    const sign = points > 0 ? '+' : points < 0 ? '−' : '';
    return sign + (points && Math.abs(points) < 0.1 ? '<0.1' : Math.abs(points).toFixed(1)) + ' pp';
  }
  if (row.before === row.after) return '0%';
  if (pct === undefined) return 'From zero';
  if (pct <= -99.95 && row.after > 0) {
    return pct <= -99.995 ? '<−99.99%' : `−${Math.abs(pct).toFixed(2)}%`;
  }
  return (pct > 0 ? '+' : '−') + (Math.abs(pct) < 0.1 ? '<0.1' : +Math.abs(pct).toFixed(1)) + '%';
}

export function formatRange(s: ComparisonSample): string {
  return `${s.count} run${s.count === 1 ? '' : 's'}` +
    (s.time && s.count > 1 ? ` · ${formatMs(s.time.min)} – ${formatMs(s.time.max)}` : '');
}

export function formatComparisonForLLM(c: PlanComparison): string {
  const out = ['# PostgreSQL plan comparison', c.summary, ...c.warnings,
    `Before: ${formatRange(c.before)}. After: ${formatRange(c.after)}.`,
    'Plan details and counters use one representative run per side.', '',
    '| Metric | Before | After | Change |', '|---|---:|---:|---:|'];
  for (const m of c.metrics) {
    out.push(`| ${m.label} | ${formatMetric(m, 'before')} | ${formatMetric(m, 'after')} | ${formatChange(m)} |`);
  }
  const label = (n?: PlanNode) => n ? `${n.id} ${n.displayTitle}` : '—';
  if (c.structureComparable) out.push('', '## Plan changes');
  for (const x of c.changes) out.push(`- ${x.reason}: ${label(x.before)} → ${label(x.after)}`);
  if (c.structureComparable && !c.changes.length) out.push('No structural changes detected.');
  for (const { before, after } of c.persistent) {
    out.push(`- Still present: ${before.title} (${before.nodeTitle}) → ${after.title} (${after.nodeTitle})`);
  }
  for (const d of c.resolved) out.push(`- Before only: ${d.title} (${d.nodeTitle})`);
  for (const d of c.introduced) out.push(`- After only: ${d.title} (${d.nodeTitle})`);
  return out.join('\n');
}
