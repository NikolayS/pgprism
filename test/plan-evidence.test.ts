import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzePlan, formatForLLM, jsonToText, parsePlan, type PlanNode } from '../src';
import { getNodeFlags } from '../src/ui/metrics';
// Unmodified fixture from https://github.com/Nebu0528/pgwhy/blob/3f976bc/tests/fixtures/cte.json
// Copyright 2026 The pgwhy contributors. See test/fixtures/pgwhy/LICENSE-MIT.
import cte from './fixtures/pgwhy/cte.json';

function node(type: string, plan: number, rows: number, ...children: object[]) {
  return { 'Node Type': type, 'Plan Rows': plan, 'Actual Rows': rows, 'Actual Loops': 1,
    'Startup Cost': 0, 'Total Cost': 100, 'Plan Width': 4, Plans: children };
}
const findings = (Plan: object) => analyzePlan({ Plan }).diagnostics.filter(d => d.code !== 'no-buffers');

test('LIMIT can truncate a scan, but cannot explain an underestimate or a bad estimate below a full sort', () => {
  const input = { Plan: node('Limit', 10, 10, node('Index Only Scan', 100000, 10)) };
  const a = analyzePlan(input);
  const scan = a.parsed.plan.plans[0]!;
  assert.equal(scan.rowEstimateFactor, 10000);
  assert.deepEqual(getNodeFlags(scan), []);
  assert.doesNotMatch(formatForLLM(input), /overestimated/);
  assert.match(formatForLLM(input, { nodeId: scan.id }), /stopped early/);
  const sort = node('Sort', 500, 10, node('Seq Scan', 500, 10000));
  assert.deepEqual(findings(node('Limit', 10, 10, sort)).map(d => d.nodeTitle), ['Seq Scan']);
  assert.equal(findings(node('Limit', 100, 100, node('Seq Scan', 1, 100))).length, 1);
});

test('bitmap combinations and repeated parent discrepancies are not separate row warnings', () => {
  for (const type of ['BitmapAnd', 'BitmapOr']) assert.deepEqual(findings(node(type, 2066, 0)), []);
  const scan = node('Seq Scan', 200, 20000);
  assert.deepEqual(findings(node('Sort', 200, 20000, scan)).map(d => d.nodeTitle), ['Seq Scan']);
  assert.equal(findings(node('Hash Join', 20000, 200, scan)).length, 2);
});

test('deep OFFSET compares direct input with output, ignoring InitPlans and rows below a top-N sort', () => {
  const init = { ...node('Result', 100000, 100000), 'Parent Relationship': 'InitPlan', 'Subplan Name': 'InitPlan 1' };
  const plan = node('Limit', 10, 10, init, node('Index Scan', 100000, 50010));
  assert.deepEqual(findings(plan).map(d => d.code), ['deep-offset']);
  const sort = node('Sort', 100000, 10, node('Seq Scan', 100000, 100000));
  assert.deepEqual(findings(node('Limit', 10, 10, init, sort)), []);
});

test('CTE producer is charged once for time, each buffer counter and temp spill diagnostics', () => {
  for (const input of [cte, jsonToText(cte)]) {
    const { parsed, diagnostics } = analyzePlan(input);
    const nodes: PlanNode[] = [];
    function walk(n: PlanNode) { nodes.push(n); n.plans.forEach(walk); }
    walk(parsed.plan);
    const sum = (f: (n: PlanNode) => number) => nodes.reduce((a, n) => a + f(n), 0);
    assert.ok(Math.abs(sum(n => n.exclusiveTimeMs) - 97.72) < 0.001);
    assert.equal(sum(n => n.exclusiveBuffers.shared.hit), 8272);
    assert.equal(sum(n => n.exclusiveBuffers.temp.written), 2309);
    assert.equal(sum(n => n.exclusiveBuffers.temp.read), 1253);
    assert.ok(!diagnostics.some(d => d.code === 'disk-spill' && d.nodeId === parsed.plan.id));
  }
});

test('nested CTE consumer, not its ancestor, pays the producer time and buffers', () => {
  const p = parsePlan(`Aggregate  (cost=1.00..2.00 rows=1 width=4) (actual time=9.000..10.000 rows=1 loops=1)
  Buffers: shared hit=10
  CTE r
    ->  Seq Scan on t  (cost=0.00..1.00 rows=5 width=4) (actual time=0.010..6.000 rows=5 loops=1)
          Buffers: shared hit=6
  ->  CTE Scan on r  (cost=0.00..1.00 rows=5 width=4) (actual time=0.010..8.000 rows=5 loops=1)
        Buffers: shared hit=8`);
  for (const n of [p.plan, p.plan.plans[1]!]) {
    assert.equal(n.exclusiveTimeMs, 2);
    assert.equal(n.exclusiveBuffers.shared.hit, 2);
  }
});

test('leading wildcards, joined pairs, slow triggers and impact ranking', () => {
  const scan = { ...node('Seq Scan', 10, 10), Filter: "(name ~~* '%bike%'::text)", 'Rows Removed by Filter': 50001, 'Shared Hit Blocks': 1000 };
  const Plan = { ...node('Nested Loop', 1, 1, scan), 'Rows Removed by Join Filter': 90000, 'Shared Hit Blocks': 1001 };
  const { diagnostics } = analyzePlan({ Plan, 'Execution Time': 100, Triggers: [
    { 'Trigger Name': 'audit', Time: 42, Calls: 15 }, { 'Trigger Name': 'fast', Time: 1, Calls: 10 }
  ] });
  assert.deepEqual(diagnostics.map(d => d.code), ['filter-discard', 'slow-trigger', 'join-filter-discard']);
  assert.match(diagnostics[0]!.detail, /pg_trgm/);
  assert.match(diagnostics[1]!.title, /audit/);
  assert.match(diagnostics[1]!.detail, /15 calls/);
  assert.doesNotMatch(findings({ ...scan, Filter: "(name ~~ 'bike%')" })[0]!.detail, /pg_trgm/);
});

test('text constraint triggers keep the constraint name and foreign key hint', () => {
  const txt = `Delete on orders  (cost=0.00..1.00 rows=0 width=0) (actual time=0.010..0.010 rows=0 loops=1)
Trigger for constraint items_fk on orders: time=10.000 calls=3
Execution Time: 12.000 ms`;
  const d = analyzePlan(txt).diagnostics.find(x => x.code === 'slow-trigger');
  assert.equal(d?.metric, 'items_fk');
  const spaced = parsePlan(txt.replace('items_fk on orders', 'items fk on order history')).triggers[0]!;
  assert.equal(spaced.constraintName, 'items fk');
  assert.equal(spaced.relation, 'order history');
  assert.match(d!.detail, /referencing columns/);
});

test('estimated repeats distinguish a potentially correlated subplan from a hashed lookup', () => {
  const input = `Seq Scan on t  (cost=0.00..9000.00 rows=2000 width=4)
  Filter: (SubPlan 1)
  SubPlan 1
    ->  Seq Scan on x  (cost=0.00..2.00 rows=1 width=4)`;
  assert.match(analyzePlan(input).diagnostics[0]!.title, /Estimated/);
  assert.deepEqual(analyzePlan(input.replace('(SubPlan', '(hashed SubPlan')).diagnostics, []);
  const nested = `Nested Loop  (cost=0.00..9000.00 rows=2000 width=4)
  ->  Seq Scan on t  (cost=0.00..50.00 rows=2000 width=4)
  ->  Seq Scan on x  (cost=0.00..2.00 rows=1 width=4)`;
  assert.equal(analyzePlan(nested).diagnostics[0]!.code, 'estimated-repeats');
});

test('rounded zero over hundreds of loops is not evidence of exactly zero rows', () => {
  const scan = { ...node('Index Scan', 1, 0), 'Actual Loops': 536 };
  assert.deepEqual(findings(scan), []);
  assert.match(formatForLLM({ Plan: scan }, { nodeId: 'n0' }), /round to zero/);
});

test('two readers advance one CTE across different counters without double-counting', () => {
  function counters(total: number, hit: number, read: number, written: number) {
    return { 'Actual Total Time': total, 'Shared Hit Blocks': hit, 'Local Read Blocks': read,
      'Temp Written Blocks': written, 'I/O Read Time': total / 2 };
  }
  const producer = { ...node('Seq Scan', 10, 10), ...counters(6, 7, 5, 1),
    'Parent Relationship': 'InitPlan', 'Subplan Name': 'CTE q' };
  const scan = { ...node('CTE Scan', 10, 10), 'CTE Name': 'q' };
  const input = { Plan: { ...node('Append', 20, 20, producer,
    { ...scan, ...counters(4, 3, 0, 1) }, { ...scan, ...counters(6, 4, 5, 1) }),
    ...counters(11, 7, 5, 2) } };
  const root = parsePlan(input).plan;
  const all = [root, ...root.plans];
  const sum = (f: (n: PlanNode) => number) => all.reduce((a, n) => a + f(n), 0);
  assert.equal(sum(n => n.exclusiveBuffers.shared.hit), 7);
  assert.equal(sum(n => n.exclusiveBuffers.local.read), 5);
  assert.equal(sum(n => n.exclusiveBuffers.temp.written), 2);
  assert.ok(all.every(n => Number.isInteger(n.exclusiveBuffers.temp.written)));
  assert.equal(sum(n => n.exclusiveTimeMs), 11);
  assert.equal(sum(n => n.exclusiveIoMs), 5.5);
});

test('expensive repeated probes still surface with missing or rounded timing', () => {
  for (const time of [undefined, 0]) {
    const scan = { ...node('Index Scan', 1, 1), 'Actual Loops': 100000, 'Actual Total Time': time };
    const check = (hits: number) => findings({ ...scan, 'Shared Hit Blocks': hits }).some(d => d.code === 'high-loops');
    assert.equal(check(300000), true);
    assert.equal(check(999), false);
  }
});

test('costs off does not invent zero estimated rows', () => {
  assert.match(formatForLLM('Seq Scan on q  (actual rows=2 loops=1)', { nodeId: 'n0' }), /est unavailable/);
});

test('lazy CTE production may stop early unless another reader requires all rows', () => {
  const producer = { ...node('Seq Scan', 10000, 1), 'Parent Relationship': 'InitPlan', 'Subplan Name': 'CTE q' };
  const scan = { ...node('CTE Scan', 10000, 1), 'CTE Name': 'q' };
  const limit = node('Limit', 1, 1, scan);
  const check = (...inputs: object[]) => parsePlan({ Plan: node('Append', 1, 1, producer, ...inputs) })
    .plan.plans[0]!.rowEstimateNote;
  assert.match(check(limit)!, /early/);
  assert.match(check(limit, limit)!, /early/);
  assert.equal(check(limit, scan), undefined);
  assert.equal(check(limit, node('Limit', 1, 1, node('Sort', 10000, 1, scan))), undefined);
});

test('rounded zero still supports a lower bound on large overestimates', () => {
  const scan = { ...node('Index Scan', 1000, 0), 'Actual Loops': 100 };
  assert.match(findings(scan)[0]!.title, /at least 2,000×/);
  assert.equal(getNodeFlags(parsePlan({ Plan: scan }).plan)[0]?.label, '↓≥2,000×');
  assert.deepEqual(findings(node('Limit', 1, 0, scan)), []);
  assert.deepEqual(findings({ ...scan, 'Plan Rows': 4 }), []);
});

test('a possible EXISTS InitPlan may stop, but a hashed SubPlan reads its input under LIMIT', () => {
  const scan = node('Seq Scan', 100000, 1);
  for (const name of ['InitPlan 1 (returns $0)', 'InitPlan exists_1']) {
    const init = { ...scan, 'Parent Relationship': 'InitPlan', 'Subplan Name': name };
    assert.deepEqual(findings(node('Result', 1, 1, init)), []);
  }
  const sub = { ...scan, 'Parent Relationship': 'SubPlan', 'Subplan Name': 'SubPlan any_1' };
  const outer = { ...node('Seq Scan', 10, 1, sub), Filter: '(NOT (ANY (id = (hashed SubPlan any_1).col1)))' };
  assert.deepEqual(findings(node('Limit', 1, 1, outer)).map(d => d.code), ['row-misestimate']);
  assert.deepEqual(findings({ ...outer, Filter: '(SubPlan any_1)' }), []);
});

test('join errors that compound past another order of magnitude are reported again', () => {
  let plan = node('Seq Scan', 1, 100);
  for (const rows of [800, 7000, 60000, 500000]) {
    plan = node('Hash Join', 1, rows, plan, node('Seq Scan', 1, 1));
  }
  assert.deepEqual(findings(plan).map(d => d.metric).sort(), ['100×', '500,000×', '7,000×']);
});

test('inserting a child row does not prompt for an index on the child foreign key', () => {
  const txt = `Insert on items  (actual time=0.000..1.000 rows=0 loops=1)
Trigger for constraint items_fk: time=10.000 calls=3
Execution Time: 12.000 ms`;
  const trigger = analyzePlan(txt).diagnostics.find(d => d.code === 'slow-trigger');
  assert.doesNotMatch(trigger!.detail, /referencing columns/);
});

test('partitioned window filters and limited bitmap heaps still read the underlying index', () => {
  const index = node('Index Scan', 100000, 100);
  const window = { ...node('WindowAgg', 50, 50, index), Window: 'w1 AS (PARTITION BY x ORDER BY y)',
    'Run Condition': '(row_number() OVER w1 <= 5)' };
  assert.deepEqual(findings(window).map(d => d.nodeTitle), ['Index Scan']);
  const bitmap = node('Bitmap Heap Scan', 100000, 1, node('Bitmap Index Scan', 100000, 100));
  assert.deepEqual(findings(node('Limit', 1, 1, bitmap)).map(d => d.nodeTitle), ['Bitmap Index Scan']);
});
