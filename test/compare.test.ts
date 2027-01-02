import test from 'node:test';
import assert from 'node:assert/strict';
import { comparePlans, formatComparisonForLLM, jsonToText } from '../src';

function plan(time: number, hits = 10, rows = 1) {
  return { Plan: { 'Node Type': 'Seq Scan', 'Relation Name': 'orders',
    'Startup Cost': 0, 'Total Cost': 50, 'Plan Rows': 1, 'Plan Width': 4,
    'Actual Loops': 1, 'Actual Rows': rows, 'Shared Hit Blocks': hits,
    'Shared Read Blocks': 1, 'Shared Dirtied Blocks': 2, 'Temp Written Blocks': 0 },
    'Execution Time': time };
}
const runs = (...times: number[]) => ({ runs: times.map(t => plan(t, t)) });

test('single-run JSON vs text shows observed values and compares visits independently of dirties', () => {
  const a = plan(12, 999);
  const b = plan(2, 99, 2);
  const c = comparePlans(JSON.stringify([a]), jsonToText(b));
  assert.equal(c.timing, 'observed');
  assert.equal(c.warnings.length, 1);
  assert.equal(c.metrics[1]?.changePercent, -90);
  assert.deepEqual(c.changes, []);
  assert.match(formatComparisonForLLM(c), /Row counts differ/);
  assert.doesNotMatch(formatComparisonForLLM(c), /faster/i);
});

test('uses medians, not best runs, with inclusive overlap boundaries and a three-run minimum', () => {
  const b = runs(6, 1, 4, 2);
  const c = comparePlans(runs(30, 10, 20), b);
  assert.equal(c.timing, 'lower');
  assert.deepEqual(c.after.time, { min: 1, median: 3, max: 6 });
  assert.equal(c.before.representative.parsed.executionTimeMs, 20);
  assert.equal(c.after.representative.parsed.executionTimeMs, 4);
  assert.equal(b.runs[0]?.['Execution Time'], 6);
  assert.equal(comparePlans(b, runs(10, 11, 12)).timing, 'higher');
  assert.equal(comparePlans(b, runs(10, 6, 9)).timing, 'overlap');
  assert.equal(comparePlans(b, runs(10, 11)).timing, 'observed');
  assert.match(formatComparisonForLLM(c), /1.00 ms – 6.00 ms/);
});

test('missing times, plans without actuals, explicit zero and unreported buffers', () => {
  const estimated = 'Seq Scan on orders  (cost=0.00..50.00 rows=1 width=4)';
  const a = plan(0, 0);
  a.Plan['Shared Read Blocks'] = a.Plan['Shared Dirtied Blocks'] = 0;
  const c = comparePlans(estimated, a);
  assert.equal(c.timing, 'unavailable');
  assert.equal(c.comparable, false);
  assert.deepEqual(comparePlans(plan(1, 0), estimated).resolved, []);
  assert.equal(c.metrics[1]?.before, undefined);
  assert.equal(c.metrics[1]?.after, 0);
  assert.equal(comparePlans(a, plan(10)).metrics[0]?.changePercent, undefined);
  assert.doesNotMatch(formatComparisonForLLM(c), /Infinity|NaN/);
  assert.equal(comparePlans({ runs: [a, estimated] }, runs(1, 2, 3)).timing, 'unavailable');
  assert.throws(() => comparePlans({ runs: [] }, a), /at least one/);
  assert.throws(() => comparePlans([a, a], a), /one plan per run/);
  assert.throws(() => comparePlans(a, 'bad input'));
});

test('match duplicate nodes by tree position and link resolved and new findings to the right nodes', () => {
  const a = plan(30);
  const scan = plan(30).Plan;
  const heavy = { ...scan, 'Rows Removed by Filter': 50000, Filter: '(id > 1)' };
  const b = { ...a, Plan: { ...a.Plan, Plans: [heavy, scan] } };
  const d = { ...a, Plan: { ...a.Plan, Plans: [scan, heavy, scan] } };
  const c = comparePlans(b, d);
  assert.deepEqual(c.changes.map(x => [x.before?.id, x.after?.id]), [['n1','n1'], ['n2','n2'], [undefined,'n3']]);
  assert.deepEqual(c.resolved.map(x => x.nodeId), ['n1']);
  assert.deepEqual(c.introduced.map(x => x.nodeId), ['n2']);
  assert.match(formatComparisonForLLM(c), /Before only: .*discarded/);
  assert.match(formatComparisonForLLM(c), /After only: .*discarded/);
  assert.equal(comparePlans(b, b).resolved.length, 0);
});

test('reordered scans stay paired with their own relation', () => {
  const left = { ...plan(12).Plan, 'Relation Name': 'left' };
  const right = { ...plan(12).Plan, 'Relation Name': 'right' };
  const join = (...Plans: object[]) => ({ Plan: { 'Node Type': 'Hash Join', Plans } });
  const c = comparePlans(join(left, right), join(right, { ...left, 'Node Type': 'Index Scan' }));
  assert.deepEqual(c.changes.map(x => x.reason), ['access', 'moved']);
  for (const x of c.changes) assert.equal(x.before?.relationName, x.after?.relationName);
});

test('do not infer fixes from missing costs, estimates, or mixed coverage within a sample', () => {
  const a = plan(12, 100, 500);
  const b = { Plan: { 'Node Type': 'Seq Scan', 'Relation Name': 'orders',
    'Actual Rows': 500, 'Actual Loops': 1, 'Shared Hit Blocks': 100 }, 'Execution Time': 9 };
  for (const c of [comparePlans(a, b), comparePlans(b, a), comparePlans({ runs: [a, b, a] }, a)]) {
    assert.equal(c.comparable, false);
    assert.deepEqual([c.resolved, c.introduced, c.persistent], [[], [], []]);
    assert.match(formatComparisonForLLM(c), /coverage differs/);
  }
  assert.equal(comparePlans({ Plan: { ...b.Plan, 'Plan Rows': 1 } }, b).comparable, false);
});

test('join strategy and scan order can change while a row estimate warning persists', () => {
  const scan = (name: string) => ({ ...plan(1).Plan, 'Relation Name': name });
  const join = (type: string, ...Plans: object[]) => ({ Plan: {
    'Node Type': type, 'Actual Loops': 1, 'Actual Rows': 536, 'Plan Rows': 6, Plans } });
  const a = join('Hash Join', scan('a'), { 'Node Type': 'Hash', Plans: [scan('b')] });
  const b = join('Nested Loop', scan('b'), scan('a'));
  const c = comparePlans(a, b);
  assert.deepEqual(c.persistent.map(p => p.before.code), ['row-misestimate']);
  assert.match(formatComparisonForLLM(c), /Still present: .*89/);
  assert.deepEqual(comparePlans(a, join('Nested Loop', scan('c'), scan('a'))).persistent, []);
});

test('shared hit rates are weighted by visits and change in percentage points', () => {
  const c = comparePlans(plan(10, 0), plan(5, 9));
  assert.match(formatComparisonForLLM(c), /Shared hit rate \| 0.0% \| 90.0% \| \+90.0 pp/);
  assert.ok(c.warnings.some(w => w.includes('Cache state')));
});

test('missing execution or I/O timings cannot resolve slow triggers or slow reads', () => {
  const trigger = `Delete on orders  (actual time=0.000..1.000 rows=0 loops=1)
Trigger for constraint items_fk on orders: time=10.000 calls=3`;
  const scan = `Seq Scan on q  (actual time=0.000..10.000 rows=1 loops=1)
  Buffers: shared read=1`;
  for (const [full, partial] of [
    [trigger + '\nExecution Time: 12.000 ms', trigger],
    [scan + '\n  I/O Timings: read=9.810', scan],
  ] as const) {
    assert.equal(comparePlans(full, partial).comparable, false);
    assert.equal(comparePlans({ runs: [full, partial] }, full).comparable, false);
  }
});

test('changed window conditions are visible even when operators stay the same', () => {
  const window = `WindowAgg  (cost=0.29..500.00 rows=10000 width=12) (actual rows=5 loops=1)
  Run Condition: (row_number() OVER (?) <= 5)
  ->  Index Scan using q_idx on q  (cost=0.29..200.00 rows=10000 width=4) (actual rows=7 loops=1)`;
  const c = comparePlans(window, window.replace('<= 5', '<= 1000'));
  assert.deepEqual(c.changes.map(x => x.reason), ['conditions']);
  assert.ok(c.before.representative.parsed.plan.plans[0]?.rowEstimateNote?.includes('early'));
});

test('mixed schema qualification cannot imply changed scans or findings', () => {
  const a = 'Seq Scan on orders  (cost=0.00..100.00 rows=1000 width=4) (actual rows=1 loops=1)';
  const b = a.replace('orders', 'public.orders');
  for (const c of [comparePlans(a, b), comparePlans(b, a), comparePlans({ runs: [a, b] }, a),
    comparePlans({ runs: [a, b] }, { runs: [b, a] })]) {
    assert.equal(c.structureComparable, false);
    assert.equal(c.comparable, false);
    assert.deepEqual(c.changes, []);
    assert.match(formatComparisonForLLM(c), /VERBOSE/);
    assert.doesNotMatch(formatComparisonForLLM(c), /Before only|After only|No structural changes/);
  }
  assert.equal(comparePlans(b, b.replace('public.', 'other.')).changes.length, 2);
});

test('an unqualified recursive worktable is compatible with VERBOSE base scans', () => {
  const a = `Recursive Union  (cost=0.00..90.00 rows=10 width=4)
  ->  Seq Scan on public.t  (cost=0.00..8.00 rows=1 width=4)
  ->  WorkTable Scan on r r_1  (cost=0.00..1.00 rows=1 width=4)
        Filter: (id < 5)`;
  assert.equal(comparePlans(a, a).comparable, true);
  assert.deepEqual(comparePlans(a, a.replace('id < 5', 'id < 10')).changes.map(x => x.reason), ['conditions']);
});

test('a cached TEXT run need not print an I/O timing line', () => {
  const head = 'Seq Scan on orders  (actual time=0.010..10.000 rows=1 loops=1)\n';
  const cold = head + '  Buffers: shared read=1000\n  I/O Timings: shared read=9.810';
  const warm = head + '  Buffers: shared hit=20';
  assert.equal(comparePlans(cold, warm).comparable, true);
  assert.equal(comparePlans({ runs: [warm, cold] }, warm).comparable, true);
  assert.equal(comparePlans({ runs: [warm, cold] }, head + '  Buffers: shared read=1').comparable, false);
});

test('rejects concatenated plans, prose and malformed JSON with side and run number', () => {
  const a = 'Limit  (actual rows=1 loops=1)\r\n  ->  Seq Scan on t  (actual rows=1 loops=1)';
  const b = 'Result  (cost=0.00..0.01 rows=1 width=4)';
  for (const invalid of [
    a + '\n' + b, a + '\r\nExecution Time: 1 ms\r\n\r\n' + b,
    'Result\nSeq Scan on t', '  Result\n  Seq Scan on t', 'Result\nExecution Time: 1 ms\nExecution Time: 2 ms',
    'QUERY PLAN\n----\nResult\n(1 row)\nQUERY PLAN\n----\nResult',
    a + '\n' + JSON.stringify([plan(1)]), 'hello\nworld', 'Sort this\nplease',
    { Plan: {} }, [plan(1), plan(2)],
  ]) {
    assert.throws(() => comparePlans(a, { runs: [a, invalid] }), /After run 2:/);
  }
  assert.throws(() => comparePlans(a + '\n' + b, b), /Before run 1: .*---/);
  assert.equal(comparePlans({ runs: [a, b] }, a).before.count, 2);
});

test('accepts bare COSTS OFF roots, worker details, conditions and custom costed nodes', () => {
  for (const input of [
    'Group\n  Group Key: id\n  ->  Sort\n        Sort Key: id\n        ->  Seq Scan on t',
    'Parallel Index Only Scan Backward using t_id on t',
    'Seq Scan on t\n  Filter: (s = \'(cost=1..2 rows=1 width=1)\'::text)',
    'Gather\n  Workers Planned: 2\n  ->  Parallel Seq Scan on t\n        Worker 0: actual rows=2 loops=1',
    'Extension Node  (cost=0.00..1.00 rows=1 width=8)',
    'Update on t\n  Update on t1\n  ->  Seq Scan on t1',
  ]) assert.deepEqual(comparePlans(input, input).changes, []);
});

test('tied executions prefer the most common shape and explain variability', () => {
  const seq = plan(10, 935);
  const index = { ...seq, Plan: { ...seq.Plan, 'Node Type': 'Index Scan', 'Shared Hit Blocks': 3 } };
  const k = plan(11, 935);
  for (const before of [[seq, index, k], [index, seq, k], [k, seq, index]]) {
    const c = comparePlans({ runs: before }, { runs: [seq, seq, k] });
    assert.equal(c.before.shapeCount, 2);
    assert.equal(c.before.representativeShapeCount, 2);
    assert.equal(c.metrics[1]?.changePercent, 0);
    assert.deepEqual(c.changes, []);
    assert.equal(c.timing, 'observed');
    assert.match(formatComparisonForLLM(c), /Before has 2 plan shapes.*2 of 3 runs/);
  }
});

test('reordering same-shape ties and untimed samples preserves all comparison output', () => {
  const a = plan(1, 100);
  const b = plan(1, 20);
  for (const c of [b, { Plan: b.Plan }, { ...b, Plan: { ...b.Plan, 'Node Type': 'Index Scan' } }]) {
    assert.deepEqual(comparePlans({ runs: [a, c] }, a), comparePlans({ runs: [c, a] }, a));
  }
});

test('changed predicates survive access changes and stay out of copied Markdown', () => {
  const a = 'Seq Scan on orders\n  Filter: (id = 123456)';
  const b = 'Index Scan using orders_pk on orders\n  Index Cond: (id = 456789)';
  const c = comparePlans(a, b);
  assert.equal(c.changes[0]?.reason, 'access');
  assert.deepEqual(c.changes[0]?.conditions, [
    { label: 'Filter', before: '(id = 123456)', after: undefined },
    { label: 'Index Cond', before: undefined, after: '(id = 456789)' },
  ]);
  assert.doesNotMatch(formatComparisonForLLM(c), /123456|456789/);
  assert.equal(comparePlans({ runs: [a, a.replace('123456', '1')] }, b).before.shapeCount, 1);
});

test('matched operator metrics include all loops and preserve missing observations', () => {
  const a = 'Seq Scan on t  (actual time=0.01..2.00 rows=3 loops=4)\n  Buffers: shared hit=10 read=2';
  const b = 'Seq Scan on t  (actual time=0.01..1.00 rows=2 loops=2)\n  Buffers: shared hit=6';
  const c = comparePlans(a, b);
  assert.deepEqual(c.changes, []);
  assert.deepEqual(c.matches[0]?.metrics.map(m => [m.label, m.before, m.after]), [
    ['Subtree time', 8, 2], ['Shared visits', 12, 6], ['Total rows (approx.)', 12, 4],
  ]);
  const rounded = comparePlans(a, 'Seq Scan on t  (actual rows=0.00 loops=536)').matches[0]!.metrics[2]!;
  assert.equal(rounded.after, undefined);
  assert.equal(rounded.changePercent, undefined);
  for (const suffix of ['', ' (never executed)', ' (actual rows=0 loops=1)']) {
    const rows = comparePlans(a, 'Seq Scan on t' + suffix).matches[0]!.metrics;
    assert.deepEqual(rows.map(m => m.after), [undefined, undefined, suffix.includes('actual') ? 0 : undefined]);
  }
  assert.deepEqual(comparePlans(a, a.replace('on t', 'on public.t')).matches, []);
});
