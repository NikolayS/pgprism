import { parsePlan } from './parser';
import type { Diagnostic, ParsedExplain, PlanAnalysis, PlanNode } from './types';
import { formatBlocks, formatCompactCount, formatFactor, formatKbAsIec, formatMs, sumBufferBlocks } from './units';

const SEV_WEIGHT = { high: 0, med: 1, low: 2 };

function errorFactor(n: PlanNode) {
  return n.rowEstimateLowerBound ?? (n.rowEstimateNote ? 0 : n.rowEstimateFactor);
}

function significantError(n: PlanNode): boolean {
  return !n.neverExecuted && errorFactor(n) >= 10 &&
    (n.totalActualRows >= 100 || n.totalPlanRows >= 100 || n.pctExclusiveTime >= 2);
}

// Compare against the last reported error in each chain. Several modest
// increases can compound into a large new discrepancy at a later join.
function rowErrors(root: PlanNode) {
  const report = new Set<PlanNode>();
  function visit(n: PlanNode): number {
    let inherited = 0;
    for (const child of n.plans) {
      const factor = visit(child);
      if (!child.subplanName && child.rowEstimateDirection === n.rowEstimateDirection) {
        inherited = Math.max(inherited, factor);
      }
    }
    if (!significantError(n)) return 0;
    const factor = errorFactor(n);
    if (inherited === factor || inherited * 10 > factor) return inherited;
    report.add(n);
    return factor;
  }
  visit(root);
  return report;
}

export function diagnosePlan(parsed: ParsedExplain): Diagnostic[] {
  const out: Diagnostic[] = [];
  const estimates = rowErrors(parsed.plan);
  let seq = 0;
  const impact = new Map<string, number>();
  const add = (d: Omit<Diagnostic, 'id'>, weight = impact.get(d.nodeId) ?? 0) => {
    const id = `diag-${seq++}`;
    impact.set(id, weight);
    out.push({ id, ...d });
  };

  // TEXT can omit the target on a single-table trigger, even when the
  // write sits inside a CTE and the root is an aggregate.
  const writeTargets = new Set<string>();
  const walk = (node: PlanNode) => {
    if (node.nodeType === 'ModifyTable' && node.relationName) writeTargets.add(node.relationName);
    const share = node.pctExclusiveTime;
    const blockShare = 100 * node.exclusiveBufferBlocks / Math.max(1, parsed.effectiveTotalBufferBlocks);
    impact.set(node.id, Math.max(share, blockShare));

    // 1. Disabled planner node (PG 18+)
    if (node.disabled) {
      add({
        severity: 'high',
        code: 'disabled-node',
        title: parsed.isAnalyze && !node.neverExecuted ? 'Planner disabled node executed' : 'Disabled node in plan',
        detail: `${node.nodeType} has Disabled = true (likely enable_* = off or no legal alternative).`,
        nodeId: node.id,
        nodeTitle: node.displayTitle,
        metric: 'Disabled',
      });
    }

    // 2. Row estimation mismatch (>= 10x on meaningful nodes)
    if (parsed.isAnalyze && estimates.has(node)) {
      const dir = node.rowEstimateDirection === 'under' ? 'underestimated' : 'overestimated';
      const factor = errorFactor(node);
      const rounded = node.rowEstimateLowerBound !== undefined;
      const isZero = !Number.isFinite(factor);
      const metricLbl = isZero
        ? `${formatCompactCount(node.totalPlanRows)} vs ${formatCompactCount(node.totalActualRows)}`
        : (rounded ? '≥' : '') + formatFactor(factor);
      add({
        severity: factor >= 100 && (share >= 5 || node.totalActualRows >= 1000) ? 'high' : 'med',
        code: 'row-misestimate',
        title: isZero
          ? `Estimated ${formatCompactCount(node.totalPlanRows)} rows, returned ${formatCompactCount(node.totalActualRows)}`
          : `Row estimate ${dir} by ${rounded ? 'at least ' : ''}${formatFactor(factor)}`,
        detail: rounded
          ? `Expected ${formatCompactCount(node.planRows!)} rows per loop. A reported average of zero can hide up to 0.5 rows per loop.`
          : `Expected ${formatCompactCount(node.totalPlanRows)} rows total, got ${formatCompactCount(node.totalActualRows)}.`,
        nodeId: node.id,
        nodeTitle: node.displayTitle,
        metric: metricLbl,
      });
    }

    // 3. Disk spill (Sort, Hash, HashAggregate, Tuplestore Storage, Temp buffers)
    const isSortDisk = node.sortSpaceType === 'Disk';
    const isGroupDisk = Boolean(node.fullSortGroups?.diskPeakKb || node.presortedGroups?.diskPeakKb);
    const isHashSpill = (node.hashBatches ?? 1) > 1 || (node.diskUsageKb ?? 0) > 0;
    const isTuplestoreDisk = node.storage === 'Disk';
    const exTemp = node.exclusiveBuffers.temp.read + node.exclusiveBuffers.temp.written;

    if (isSortDisk || isGroupDisk || isHashSpill || isTuplestoreDisk || exTemp > 0) {
      const bits: string[] = [];
      if (isSortDisk && node.sortSpaceUsedKb) bits.push(`sort disk ${formatKbAsIec(node.sortSpaceUsedKb)}`);
      if (node.diskUsageKb) bits.push(`hash disk ${formatKbAsIec(node.diskUsageKb)}`);
      if ((node.hashBatches ?? 1) > 1) bits.push(`${node.hashBatches} hash batches`);
      if ((node.hashAggBatches ?? 1) > 1) bits.push(`${node.hashAggBatches} agg batches`);
      if (isTuplestoreDisk && node.maximumStorageKb) bits.push(`tuplestore disk ${formatKbAsIec(node.maximumStorageKb)}`);
      if (exTemp > 0) bits.push(`temp I/O ${formatBlocks(exTemp)}`);
      add({
        severity: 'high',
        code: 'disk-spill',
        title: 'Spilled to temporary disk',
        detail: `${bits.join(', ')}. Consider raising work_mem or reducing input rows.`,
        nodeId: node.id,
        nodeTitle: node.displayTitle,
        metric: exTemp > 0 ? formatBlocks(exTemp) : node.diskUsageKb ? formatKbAsIec(node.diskUsageKb) : 'Disk',
      });
    }

    // 4. Lossy Bitmap Heap Scan
    if ((node.lossyHeapBlocks ?? 0) > 0) {
      const exact = node.exactHeapBlocks ?? 0;
      const lossy = node.lossyHeapBlocks ?? 0;
      add({
        severity: lossy > exact ? 'high' : 'med',
        code: 'lossy-bitmap',
        title: `Lossy bitmap pages (${formatCompactCount(lossy)})`,
        detail: `${formatCompactCount(lossy)} lossy vs ${formatCompactCount(exact)} exact pages; bitmap exceeded work_mem and forced rechecks.`,
        nodeId: node.id,
        nodeTitle: node.displayTitle,
        metric: `${formatCompactCount(lossy)} lossy`,
      });
    }

    // A join rejects candidate pairs, while a scan filters tuples. Combining
    // the two counts can hide the actual source of the work.
    const loops = Math.max(node.actualLoops ?? 1, 1);
    const joinRemoved = (node.rowsRemovedByJoinFilter ?? 0) * loops;
    const removed = ((node.rowsRemovedByFilter ?? 0) + (node.rowsRemovedByIndexRecheck ?? 0)) * loops;
    const seen = node.totalActualRows + removed;
    if (removed >= 1000 && removed / seen >= 0.8) {
      const pct = ((removed / seen) * 100).toFixed(1);
      const wildcard = node.nodeType.endsWith('Scan') && (node.rowsRemovedByFilter ?? 0) > 0 &&
        /(?:^|[\s(])(?:~~\*?|I?LIKE)\s+'[%_]/i.test(node.filter ?? '');
      add({
        severity: share >= 15 || removed >= 50000 ? 'high' : 'med',
        code: 'filter-discard',
        title: `${pct}% rows discarded by filter`,
        detail: `Removed ${formatCompactCount(removed)} of ${formatCompactCount(seen)} rows after reading them.` +
          (wildcard ? ' For leading wildcards, check whether a pg_trgm index could help.' : ''),
        nodeId: node.id,
        nodeTitle: node.displayTitle,
        metric: `${pct}% dropped`,
      });
    }
    if (joinRemoved >= 1000 && joinRemoved >= 4 * seen) {
      add({
        severity: share >= 15 || joinRemoved >= 50000 ? 'high' : 'med',
        code: 'join-filter-discard',
        title: `Join filter rejected ${formatCompactCount(joinRemoved)} candidate pairs`,
        detail: 'Check whether the join condition can narrow the candidates earlier.' +
          (node.joinFilter ? ` Join filter: ${node.joinFilter}` : ''),
        nodeId: node.id,
        nodeTitle: node.displayTitle,
      });
    }

    const inputs = node.plans.filter(c => !c.subplanName);
    if (parsed.isAnalyze && node.nodeType === 'Limit' && inputs.length === 1 && node.actualRows !== undefined) {
      const read = inputs[0]!.totalActualRows;
      if (read >= 10000 && read >= 10 * node.totalActualRows) {
        add({
          severity: 'med',
          code: 'deep-offset',
          title: `Limit skipped about ${formatCompactCount(read - node.totalActualRows)} rows`,
          detail: `Consumed ${formatCompactCount(read)} rows to return ${formatCompactCount(node.totalActualRows)}. For deep OFFSET pagination, try keyset pagination with a unique ordering.`,
          nodeId: node.id,
          nodeTitle: node.displayTitle,
        }, node.pctExecutionTime);
      }
    }

    if (!parsed.isAnalyze && node.exclusiveCost >= 0.25 * parsed.effectiveTotalCost && node.exclusiveCost > 0) {
      const outerRows = inputs[0]?.planRows ?? 0;
      const expressions = [node.filter, node.joinFilter, node.indexCond, ...(node.output ?? [])].join(' ');
      for (const c of node.plans) {
        const inner = node.nodeType === 'Nested Loop' && c === inputs[1] && outerRows >= 1000;
        const sub = c.parentRelationship === 'SubPlan' && c.subplanName &&
          Array.from(expressions.matchAll(/\b(hashed\s+)?(SubPlan\s+\w+)\b/g))
            .some(m => !m[1] && m[2] === c.subplanName);
        if (!inner && !sub) continue;
        add({
          severity: 'med',
          code: 'estimated-repeats',
          title: `Estimated: possible repeated ${inner ? 'inner probes' : 'subplan execution'}`,
          detail: (inner ? `The outer side estimates ${formatCompactCount(outerRows)} rows. ` : '') +
            'Check actual loops and buffer visits with EXPLAIN ANALYZE when safe. Caching can reduce repeated work.',
          nodeId: c.id,
          nodeTitle: c.displayTitle,
        }, 100 * node.exclusiveCost / parsed.effectiveTotalCost);
      }
    }

    // 6. Heap fetches on Index Only Scan
    if (node.nodeType === 'Index Only Scan' && (node.heapFetches ?? 0) > 0) {
      const ratio = node.totalActualRows > 0 ? node.heapFetches! / node.totalActualRows : 1;
      if (node.heapFetches! >= 100 || ratio >= 0.25) {
        add({
          severity: ratio >= 0.5 && node.heapFetches! >= 1000 ? 'med' : 'low',
          code: 'heap-fetches',
          title: `Index Only Scan fetched ${formatCompactCount(node.heapFetches!)} heap tuples`,
          detail: 'Visibility map bits are unset on touched pages; VACUUM can restore index-only efficiency.',
          nodeId: node.id,
          nodeTitle: node.displayTitle,
          metric: `${formatCompactCount(node.heapFetches!)} fetches`,
        });
      }
    }

    // 7. Physical shared buffer reads (OS cache / storage I/O)
    const exRead = node.exclusiveBuffers.shared.read;
    if (exRead >= 128 || node.exclusiveIoMs >= 5) {
      const readBytes = formatBlocks(exRead);
      const ioDetail = node.exclusiveIoMs > 0 ? ` (${formatMs(node.exclusiveIoMs)} I/O)` : '';
      add({
        severity: node.exclusiveIoMs >= 50 || exRead >= 4096 ? 'high' : 'med',
        code: 'shared-reads',
        title: `Shared reads: ${readBytes}${ioDetail}`,
        detail: `${formatCompactCount(exRead)} blocks missed shared_buffers.`,
        nodeId: node.id,
        nodeTitle: node.displayTitle,
        metric: readBytes,
      });
    }

    // 8. Parallel worker shortfall
    if (
      node.workersPlanned !== undefined &&
      node.workersLaunched !== undefined &&
      node.workersLaunched < node.workersPlanned
    ) {
      add({
        severity: node.workersLaunched === 0 ? 'med' : 'low',
        code: 'worker-shortfall',
        title: `Only ${node.workersLaunched}/${node.workersPlanned} parallel workers launched`,
        detail: 'Parallel worker pool was saturated (check max_parallel_workers / max_worker_processes).',
        nodeId: node.id,
        nodeTitle: node.displayTitle,
        metric: `${node.workersLaunched}/${node.workersPlanned}`,
      });
    }

    // 9. Memoize cache pressure
    if (node.nodeType === 'Memoize' && (node.cacheHits !== undefined || node.cacheMisses !== undefined)) {
      const total = (node.cacheHits ?? 0) + (node.cacheMisses ?? 0);
      if (total >= 100) {
        const hitPct = ((node.cacheHits ?? 0) / total) * 100;
        if (hitPct < 50 || (node.cacheEvictions ?? 0) > 0 || (node.cacheOverflows ?? 0) > 0) {
          add({
            severity: hitPct < 25 ? 'med' : 'low',
            code: 'memoize-pressure',
            title: `Memoize hit rate ${hitPct.toFixed(1)}%`,
            detail: `${formatCompactCount(node.cacheHits ?? 0)} hits, ${formatCompactCount(node.cacheMisses ?? 0)} misses, ${formatCompactCount(node.cacheEvictions ?? 0)} evictions.`,
            nodeId: node.id,
            nodeTitle: node.displayTitle,
            metric: `${hitPct.toFixed(0)}% hit`,
          });
        }
      }
    }

    // 10. High loop multiplier
    const visits = node.exclusiveBuffers.shared.hit + node.exclusiveBuffers.shared.read;
    const root = parsed.plan.buffers.shared;
    const visitShare = 100 * visits / Math.max(1, root.hit + root.read);
    if (loops >= 1000 && (share >= 15 || (visits >= 1000 && visitShare >= 15))) {
      const byTime = share >= 15;
      const weight = byTime ? `${share.toFixed(1)}% self time` : `${visitShare.toFixed(1)}% of shared visits`;
      add({
        severity: 'med',
        code: 'high-loops',
        title: `Executed ${formatCompactCount(loops)} loops (${weight})`,
        detail: byTime ? `Node ran ${formatCompactCount(loops)} times at ${formatMs(node.actualTotalTime)}/loop.`
          : `${formatCompactCount(visits)} shared buffer visits. Check repeated probes even when per-loop timing is missing or rounded.`,
        nodeId: node.id,
        nodeTitle: node.displayTitle,
        metric: `${formatCompactCount(loops)} loops`,
      });
    }

    for (const c of node.plans) walk(c);
  };

  walk(parsed.plan);

  // Plan-level missing BUFFERS tip on ANALYZE plans
  if (parsed.isAnalyze && !parsed.hasBuffers) {
    add({
      severity: 'low',
      code: 'no-buffers',
      title: 'No BUFFERS data recorded',
      detail: 'Run explain (analyze, buffers) to measure actual page work independent of cache warmth.',
      nodeId: parsed.plan.id,
      nodeTitle: parsed.plan.displayTitle,
      metric: 'Missing BUFFERS',
    }, 0);
  }

  // Plan-level JIT overhead check
  const jitTotal = parsed.jit?.timing?.totalMs ?? 0;
  if (jitTotal > 0 && parsed.effectiveTotalTimeMs > 0) {
    const jitPct = (jitTotal / parsed.effectiveTotalTimeMs) * 100;
    if (jitPct >= 20 && jitTotal >= 5) {
      add({
        severity: jitPct >= 40 ? 'high' : 'med',
        code: 'jit-overhead',
        title: `JIT took ${formatMs(jitTotal)} (${jitPct.toFixed(0)}% of execution)`,
        detail: `${parsed.jit!.functions} compiled functions; consider raising jit_above_cost or disabling JIT for short queries.`,
        nodeId: parsed.plan.id,
        nodeTitle: parsed.plan.displayTitle,
        metric: `${jitPct.toFixed(0)}% JIT`,
      }, jitPct);
    }
  }

  // BEFORE triggers can already be included in a node. Never add these times to the plan total.
  if (parsed.executionTimeMs && parsed.executionTimeMs > 0) {
    for (const t of parsed.triggers) {
      if (!t.timeMs) continue;
      const pct = 100 * t.timeMs / parsed.executionTimeMs;
      if (pct < 10) continue;
      add({
        severity: pct >= 40 ? 'high' : 'med',
        code: 'slow-trigger',
        title: `Trigger ${t.constraintName ?? t.name}${t.relation ? ` on ${t.relation}` : ''} took ${formatMs(t.timeMs)} (${pct.toFixed(0)}%)`,
        triggerRelation: t.relation ?? (writeTargets.size === 1 ? writeTargets.values().next().value : undefined),
        detail: `${formatCompactCount(t.calls)} calls.` +
          (t.constraintName && ['Delete', 'Update'].includes(parsed.plan.operation ?? parsed.plan.nodeType)
            ? ' For foreign keys on the referenced table, check indexes on the referencing columns.' : ''),
        nodeId: parsed.plan.id,
        nodeTitle: parsed.plan.displayTitle,
        metric: t.constraintName ?? t.name,
      }, pct);
    }
  }

  out.sort((a, b) => SEV_WEIGHT[a.severity] - SEV_WEIGHT[b.severity] ||
    impact.get(b.id)! - impact.get(a.id)!);
  return out;
}

function isParsedExplain(v: unknown): v is ParsedExplain {
  return (
    v !== null &&
    typeof v === 'object' &&
    'plan' in v &&
    'hotPathIds' in v &&
    'nodeCount' in v
  );
}

export function analyzePlan(planInput: string | unknown): PlanAnalysis {
  const parsed = isParsedExplain(planInput) ? planInput : parsePlan(planInput);
  const diagnostics = diagnosePlan(parsed);
  const b = parsed.plan.buffers;
  const sharedDenom = b.shared.hit + b.shared.read;
  const bufferHitPercent = sharedDenom > 0 ? (b.shared.hit / sharedDenom) * 100 : null;
  return {
    parsed,
    diagnostics,
    exclusiveTimeMs: parsed.effectiveTotalTimeMs,
    exclusiveIoMs: parsed.effectiveTotalIoMs,
    exclusiveCpuMs: parsed.effectiveTotalCpuMs,
    totalBufferBlocks: sumBufferBlocks(b),
    bufferHitPercent,
    byRelation: parsed.byRelation,
    byNodeType: parsed.byNodeType,
  };
}
