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

test('an inserted duplicate cannot move a persistent warning to an unrelated scan', () => {
  const scan = plan(30).Plan;
  const heavy = { ...scan, 'Rows Removed by Filter': 50000, Filter: '(id > 1)' };
  const append = (...Plans: object[]) => ({ Plan: { 'Node Type': 'Append', Plans } });
  const a = append(heavy, scan);
  const b = append(scan, heavy, scan);
  const c = comparePlans(a, b);
  assert.deepEqual(c.matches.map(x => [x.before.id, x.after.id]), [['n1', 'n2']]);
  assert.deepEqual(c.persistent.map(x => [x.before.nodeId, x.after.nodeId]), [['n1', 'n2']]);
  assert.deepEqual(c.ambiguous.before.map(n => n.id), ['n2']);
  assert.deepEqual(c.ambiguous.after.map(n => n.id), ['n1', 'n3']);
  assert.deepEqual([c.resolved, c.introduced], [[], []]);
  assert.match(formatComparisonForLLM(c), /Still present: .*discarded/);
  assert.deepEqual(comparePlans(a, a).ambiguous, { before: [], after: [] });
});

test('indistinguishable scans never inherit matches or diagnostics from position or elapsed time', () => {
  const a = { ...plan(1, 5).Plan, Filter: '(tenant_id = 7)', 'Rows Removed by Filter': 90000 };
  const b = { ...a, 'Rows Removed by Filter': 0, 'Shared Hit Blocks': 1 };
  const append = (...Plans: object[]) => ({ Plan: { 'Node Type': 'Append', Plans } });
  const c = comparePlans(append(a, b), append(b, a));
  assert.deepEqual(c.matches.map(m => m.before.nodeType), ['Append']);
  assert.deepEqual(c.changes, []);
  assert.deepEqual([c.persistent, c.resolved, c.introduced], [[], [], []]);
  assert.match(formatComparisonForLLM(c), /Ambiguous matches .*2 before, 2 after/);
  assert.doesNotMatch(formatComparisonForLLM(c), /No structural changes|tenant_id|Before only|After only/);
});

test('reordered union branches with regenerated aliases are not matched by ordinal', () => {
  const before = `Append
  ->  Aggregate
        ->  Seq Scan on orders o
              Filter: (id < 5)
  ->  Aggregate
        ->  Seq Scan on orders o_1
              Filter: (id > 9)`;
  const after = before.replace('< 5', '> 9').replace('o_1\n              Filter: (id > 9)', 'o_1\n              Filter: (id < 5)');
  const c = comparePlans(before, after);
  assert.deepEqual(c.matches.map(m => m.before.nodeType), ['Append']);
  assert.equal(c.ambiguous.before.length, 4);
  assert.equal(c.ambiguous.after.length, 4);
  assert.deepEqual(c.changes, []);
  assert.equal(comparePlans(before, before).matches.length, 5);
});

test('join and wrapper matches require compatible inputs, including below other joins', () => {
  const scan = (name: string) => ({ 'Node Type': 'Seq Scan', 'Relation Name': name });
  const op = (name: string, ...Plans: object[]) => ({ 'Node Type': name, Plans });
  const a = scan('customers'), b = scan('products'), c = scan('orders'), d = scan('regions');
  const query = (leaf: object, type = 'Hash Join') => ({ Plan: op('Sort', op(type,
    op('Nested Loop', a, b), op('Hash', leaf))) });
  const changed = comparePlans(query(c), query(d));
  assert.deepEqual(changed.matches.map(m => m.before.nodeType), ['Nested Loop', 'Seq Scan', 'Seq Scan']);
  const strategy = comparePlans(query(c), query(c, 'Merge Join'));
  assert.equal(strategy.matches.length, 7);
  assert.equal(strategy.changes[0]?.reason, 'access');
  const swapped = (left: object, right: object) => ({ Plan: { ...op('Nested Loop', left, right), 'Join Type': 'Left' } });
  assert.deepEqual(comparePlans(swapped(a, b), swapped(b, a)).matches.map(m => m.before.nodeType), ['Seq Scan', 'Seq Scan']);
});

test('subplan scope extends to descendants even if another branch has the same scan', () => {
  const query = (label: string) => `Result
  SubPlan ${label}
    ->  Aggregate
          ->  Seq Scan on accounts`;
  const c = comparePlans(query('1'), query('2'));
  assert.ok(!c.matches.some(m => m.before.nodeType === 'Seq Scan'));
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

test('pasted fragments and function names retain their logical identity across formats', () => {
  const json = { Plan: { 'Node Type': 'Function Scan', 'Function Name': 'generate_series', Alias: 's' } };
  const text = '  ->  Function Scan on generate_series s';
  assert.deepEqual(comparePlans(text, json).changes, []);
  assert.equal(comparePlans(text, 'Seq Scan on generate_series s').matches.length, 0);
  const a = `->  Index Scan using orders_pkey on orders
      SubPlan
        ->  Seq Scan on lines
        ->  Seq Scan on items`;
  const c = comparePlans(a, a);
  assert.deepEqual(c.matches.map(m => m.before.subplanName), [undefined, 'SubPlan', 'SubPlan']);
});

test('numeric alias suffixes cannot establish a unique mapping in an Append', () => {
  const a = `Append
  ->  Seq Scan on orders o
  ->  Seq Scan on orders o_1`;
  const c = comparePlans(a, a);
  assert.equal(c.ambiguous.before.length, 2);
  assert.equal(c.ambiguous.after.length, 2);
  const renamed = comparePlans('Append\n  ->  Sort\n        ->  Seq Scan on orders o_1',
    'Append\n  ->  Sort\n        ->  Seq Scan on orders o_2');
  assert.deepEqual(renamed.matches, []);
});

test('pruning an Append retains the surviving partition and its findings', () => {
  for (const target of ['orders_2024', 'orders_2024 p_1']) {
    const scan = `Seq Scan on ${target}  (actual rows=1 loops=1)
        Filter: (customer_id = 3)
        Rows Removed by Filter: 50000`;
    const partitioned = `Append  (actual rows=1 loops=1)
  ->  ${scan}
  ->  Seq Scan on orders_2025  (never executed)`;
    for (const c of [comparePlans(partitioned, scan), comparePlans(scan, partitioned)]) {
      assert.equal(c.matches.length, 1);
      assert.equal(c.matches[0]?.before.relationName, 'orders_2024');
      assert.deepEqual(c.persistent.map(m => m.before.code).sort(), ['filter-discard', 'no-buffers']);
      assert.deepEqual([c.introduced, c.resolved], [[], []]);
    }
  }
});

test('bitmap children carry the schema and alias of their heap even below BitmapOr', () => {
  const heap = `Bitmap Heap Scan on foo.events e
  ->  BitmapOr
        ->  Bitmap Index Scan on same_index
        ->  Bitmap Index Scan on same_other_index`;
  for (const other of [heap.replace('foo.', 'bar.'), heap.replace('events e', 'events x')]) {
    assert.equal(comparePlans(heap, other).matches.length, 0);
  }
  assert.equal(comparePlans(heap, heap).matches.length, 4);
});

test('summary and matched metrics agree for pasted fragments with many loops', () => {
  const sub = '->  Index Scan using ix on events  (actual time=0.000..0.001 rows=1 loops=1000)';
  const other = sub.replace('0.001', '0.000').replace('1000', '500');
  const c = comparePlans(sub, other);
  const total = c.metrics.find(m => m.unit === 'rows');
  assert.deepEqual(total, c.matches[0]!.metrics.find(m => m.unit === 'rows'));
  assert.equal(total?.changePercent, -50);
  assert.match(c.warnings.join(' '), /Row counts differ/);
  assert.equal(comparePlans({ runs: [sub, other] }, sub).before.differentRows, true);
  const duration = c.matches[0]!.metrics.find(m => m.unit === 'ms');
  assert.equal(duration?.before, 1);
  assert.equal(duration?.after, undefined);
  assert.equal(duration?.changePercent, undefined);
  for (const op of ['BitmapAnd', 'BitmapOr']) {
    const a = `${op}  (actual rows=0 loops=1)`;
    const both = comparePlans(a, a);
    assert.ok(!both.metrics.some(m => m.unit === 'rows'));
    assert.ok(!both.matches[0]!.metrics.some(m => m.unit === 'rows'));
  }
});

test('anonymous InitPlan group ends before a normal child of Limit', () => {
  const a = `Limit  (cost=1.00..2.00 rows=1 width=4) (actual rows=1 loops=1)
  InitPlan
    ->  Result  (actual rows=1 loops=1)
  ->  Seq Scan on orders  (cost=0.00..20000.00 rows=1000000 width=4) (actual rows=10001 loops=1)`;
  const c = comparePlans(a, a);
  assert.deepEqual(c.before.representative.parsed.plan.plans.map(n => n.parentRelationship), ['InitPlan', 'Outer']);
  assert.deepEqual(c.persistent.map(m => m.before.code).sort(), ['deep-offset', 'no-buffers']);
});

test('cache warning includes exactly twenty percentage points despite floating-point rounding', () => {
  const scan = (hits: number) => `Seq Scan on t  (actual rows=1 loops=1)
  Buffers: shared hit=${hits} read=${15 - hits}`;
  assert.match(comparePlans(scan(4), scan(7)).warnings.join(' '), /Cache state/);
  assert.match(comparePlans(scan(7), scan(4)).warnings.join(' '), /Cache state/);
  assert.deepEqual(comparePlans(scan(4), scan(6)).warnings, []);
});

test('an inner join reorder preserves the full join and its sort, but not different intermediate joins', () => {
  const scan = (name: string) => ({ 'Node Type': 'Seq Scan', 'Relation Name': name });
  const join = (...Plans: object[]) => ({ 'Node Type': 'Hash Join', Plans });
  const query = (child: object) => ({ Plan: { 'Node Type': 'Limit', Plans: [{
    'Node Type': 'Sort', 'Sort Method': 'external merge', 'Sort Space Type': 'Disk',
    'Sort Space Used': 4096, 'Actual Rows': 100000, 'Actual Loops': 1,
    'Shared Hit Blocks': 3, Plans: [child],
  }] } });
  const a = scan('a'), b = scan('b'), c = scan('c');
  const report = comparePlans(query(join(join(a, b), c)), query(join(join(a, c), b)));
  assert.deepEqual(report.matches.map(m => m.before.id), ['n0', 'n1', 'n2', 'n4', 'n5', 'n6']);
  assert.ok(report.persistent.some(p => p.before.code === 'disk-spill'));
  assert.deepEqual(report.matches.filter(m => m.before.nodeType === 'Hash Join').map(m => m.after.id), ['n2']);
});

test('mirrored outer joins retain their preserved input, including across wrappers', () => {
  for (const kind of ['Left', 'Semi', 'Anti']) {
    const first = `Hash ${kind} Join
  ->  Seq Scan on a
  ->  Hash
        ->  Seq Scan on b`;
    const right = kind === 'Left' ? 'Right' : `Right ${kind}`;
    const second = `Merge ${right} Join
  ->  Sort
        ->  Seq Scan on b
  ->  Seq Scan on a`;
    assert.ok(comparePlans(first, second).matches.some(m => m.before.id === 'n0' && m.after.id === 'n0'));
    const wrong = second.replace('on a', 'on b').replace('on b', 'on a');
    assert.ok(!comparePlans(first, wrong).matches.some(m => m.before.id === 'n0'));
  }
});

test('join inputs exclude InitPlans and SUBPLAN labels are normalized across PostgreSQL versions', () => {
  const first = `Hash Join
  InitPlan 1 (returns $0)
    ->  Aggregate
          ->  Seq Scan on prices
  ->  Seq Scan on items
  ->  Hash
        ->  Seq Scan on orders`;
  const second = `Nested Loop
  InitPlan 1
    ->  Aggregate
          ->  Seq Scan on prices
  ->  Seq Scan on orders
  ->  Index Scan using items_pkey on items`;
  const c = comparePlans(first, second);
  assert.equal(c.matches.length, 5);
  assert.equal(c.matches[0]?.after.nodeType, 'Nested Loop');
  assert.equal(comparePlans(first, second.replace('InitPlan 1', 'InitPlan 2')).matches.length, 3);
});

test('partition pruning can change aliases but never the physical table in a match', () => {
  const all = `Append
  ->  Seq Scan on orders_2023 shipments_1
  ->  Seq Scan on orders_2024 shipments_2
  ->  Seq Scan on orders_2025 shipments_3`;
  const some = `Append
  ->  Seq Scan on orders_2024 shipments_1
  ->  Seq Scan on orders_2025 shipments_2`;
  const one = 'Seq Scan on orders_2025 shipments';
  for (const other of [some, one]) {
    const c = comparePlans(all, other);
    assert.equal(c.matches.length, other === some ? 3 : 1);
    assert.ok(c.matches.every(m => m.before.relationName === m.after.relationName));
    assert.ok(!c.changes.some(m => m.reason === 'access'));
    assert.deepEqual(c.ambiguous, { before: [], after: [] });
  }
});

test('Append aliases do not group unrelated self joins or renumber repeated tables', () => {
  const join = `Nested Loop
  ->  Append
        ->  Seq Scan on shipments_2023 p_1
        ->  Seq Scan on shipments_2024 p_2
  ->  Hash Join
        ->  Seq Scan on people p
        ->  Seq Scan on people p_1`;
  assert.deepEqual(comparePlans(join, join).ambiguous, { before: [], after: [] });
  const mixed = `Append
  ->  Seq Scan on orders p_1
        Filter: (id = 7)
  ->  Seq Scan on orders p_2
        Filter: (id = 23)
  ->  Seq Scan on shipments p_3`;
  const c = comparePlans(mixed, 'Seq Scan on orders p\n  Filter: (id = 7)');
  assert.equal(c.matches.length, 0);
  assert.equal(c.ambiguous.before.length, 2);
});

test('an ambiguous root cannot resolve statement-level findings', () => {
  const scan = { 'Node Type': 'Seq Scan', 'Relation Name': 't', Alias: 'a', 'Actual Rows': 1, 'Actual Loops': 1 };
  const metadata = { JIT: { Functions: 1, Timing: { Total: 10 } }, 'Execution Time': 12 };
  const one = { Plan: scan, ...metadata };
  const all = { Plan: { 'Node Type': 'Append', 'Actual Rows': 1, 'Actual Loops': 1,
    Plans: [scan, { ...scan, Alias: 'a_1', 'Actual Loops': 0 }] }, ...metadata };
  for (const c of [comparePlans(all, one), comparePlans(one, all)]) {
    assert.equal(c.ambiguous.before.length + c.ambiguous.after.length, 3);
    assert.deepEqual(c.persistent.map(p => p.before.code).sort(), ['jit-overhead', 'no-buffers']);
    assert.deepEqual([c.introduced, c.resolved], [[], []]);
  }
});

test('a Merge Append can prune partition scans beneath Sort', () => {
  const all = `Merge Append
  ->  Sort
        ->  Seq Scan on orders_2024 p_1
  ->  Sort
        ->  Seq Scan on orders_2025 p_2`;
  const one = `Sort
  ->  Seq Scan on orders_2025 p`;
  const c = comparePlans(all, one);
  assert.deepEqual(c.ambiguous, { before: [], after: [] });
  assert.deepEqual(c.matches.map(m => m.before.displayTitle), ['Sort', 'Seq Scan on orders_2025 p_2']);
  assert.ok(!c.changes.some(m => m.reason === 'access'));
});

test('duplicate scans in a different InitPlan do not affect partition renumbering', () => {
  const before = `Result
  InitPlan 1 (returns $0)
    ->  Aggregate
          ->  Append
                ->  Seq Scan on orders_2024 p_1
                ->  Seq Scan on orders_2025 p_2`;
  const after = `Result
  InitPlan 1
    ->  Aggregate
          ->  Seq Scan on orders_2025 p
  InitPlan 2
    ->  Aggregate
          ->  Append
                ->  Seq Scan on orders_2025 p_1
                ->  Seq Scan on orders_2025 p_2`;
  for (const c of [comparePlans(before, after), comparePlans(after, before)]) {
    assert.deepEqual(c.ambiguous, { before: [], after: [] });
    assert.equal(c.matches.filter(m => m.before.relationName === 'orders_2025').length, 1);
  }
});

test('grouping sets retain order, duplicates, empty sets and extra sort keys across formats', () => {
  const grouped = { Plan: { 'Node Type': 'Aggregate', Strategy: 'Sorted', 'Grouping Sets': [
    { 'Group Keys': [['a', 'b'], ['a'], [], []] },
    { 'Sort Key': ['b'], 'Group Keys': [['b']] },
  ] } };
  const text = `GroupAggregate
  Group Key: a, b
  Group Key: a
  Group Key: ()
  Group Key: ()
  Sort Key: b
    Group Key: b`;
  assert.deepEqual(comparePlans(text, grouped).changes, []);
  assert.deepEqual(comparePlans(text, jsonToText(grouped)).changes, []);
  const mixed = { Plan: { 'Node Type': 'Aggregate', Strategy: 'Mixed', 'Grouping Sets': [
    { 'Hash Keys': [['a', 'b']] }, { 'Hash Keys': [['a']] }, { 'Group Keys': [[]] },
  ] } };
  const hashes = 'MixedAggregate\n  Hash Key: a, b\n  Hash Key: a\n  Group Key: ()';
  assert.deepEqual(comparePlans(hashes, mixed).changes, []);
  for (const [a, b] of [[hashes, hashes.replace('a, b', 'c')], [text, text.replace('  Group Key: ()\n', '')]]) {
    assert.equal(comparePlans(a, b).changes[0]?.conditions?.[0]?.label, 'Grouping Sets');
  }
});

test('triggers with the same name on different partitions are separate findings', () => {
  const plan = (relation: string) => ({
    Plan: { 'Node Type': 'ModifyTable', Operation: 'Delete', 'Relation Name': 'events',
      'Actual Rows': 0, 'Actual Loops': 1, 'Actual Startup Time': 0, 'Actual Total Time': 1 },
    Triggers: [{ 'Trigger Name': 'audit', Relation: relation, Time: 10, Calls: 1 }],
    'Execution Time': 12
  });
  const before = plan('events_2024');
  const after = plan('events_2025');
  const text = jsonToText(before);
  assert.match(text, /Trigger audit on events_2024:/);
  assert.ok(comparePlans(text, before).persistent.some(p => p.before.code === 'slow-trigger'));
  const c = comparePlans(text, after);
  assert.match(c.resolved[0]!.title, /audit on events_2024/);
  assert.match(c.introduced[0]!.title, /audit on events_2025/);
});

test('quoted names and custom scan providers compare by meaning across formats', () => {
  const table = { Schema: 'Billing.Test', 'Relation Name': 'Line Item', Alias: 'a.b "quote"' };
  const title = '"Billing.Test"."Line Item" "a.b ""quote"""';
  for (const [text, node] of [
    [`Index Scan using "Id ""lookup""" on ${title}`, { 'Node Type': 'Index Scan', 'Index Name': 'Id "lookup"' }],
    [`Custom Scan (Example) on ${title}`, { 'Node Type': 'Custom Scan', 'Custom Plan Provider': 'Example' }],
    [`Update on ${title}`, { 'Node Type': 'ModifyTable', Operation: 'Update' }],
  ] as const) {
    const plan = { Plan: { ...table, ...node } };
    const c = comparePlans(text, plan);
    assert.deepEqual(c.changes, []);
    assert.equal(c.matches[0]?.before.alias, table.Alias);
    assert.equal(c.matches[0]?.before.schema, table.Schema);
    assert.equal(comparePlans({ runs: [text, plan] }, plan).before.shapeCount, 1);
  }
  const custom = 'Custom Scan (Example) on items';
  assert.equal(comparePlans(custom, custom.replace('Example', 'Other')).changes[0]?.reason, 'access');
});

test('local visits include hits and reads, and remain distinct from shared and spill visits', () => {
  const a = 'Seq Scan on orders  (actual rows=1 loops=1)\n  Buffers: local hit=7 read=5';
  const c = comparePlans(a, a.replace('hit=7', 'hit=1'));
  for (const metrics of [c.metrics, c.matches[0]!.metrics]) {
    const local = metrics.find(m => m.label.startsWith('Local visits'));
    assert.deepEqual([local?.before, local?.after], [12, 6]);
    assert.equal(metrics.find(m => m.label.startsWith('Shared visits'))?.before, 0);
  }
});

test('numeric partition names can coincide with aliases beneath partitionwise aggregates', () => {
  for (const wrap of ['', 'HashAggregate\n        ->  ']) {
    const all = `Append
  ->  ${wrap}Seq Scan on events_1
  ->  ${wrap}Seq Scan on events_2
  ->  ${wrap}Seq Scan on events_3`;
    const one = `${wrap}Seq Scan on events_3 events`;
    const c = comparePlans(all, one);
    assert.deepEqual(c.ambiguous, { before: [], after: [] });
    assert.equal(c.matches.at(-1)?.before.relationName, 'events_3');
    assert.equal(c.matches.at(-1)?.after.relationName, 'events_3');
  }
});

test('strategy changes retain the containing sort and final aggregate', () => {
  const a = `Limit
  ->  Sort
        ->  HashAggregate
              ->  Seq Scan on t`;
  const b = `Limit
  ->  Sort
        ->  GroupAggregate
              ->  Index Scan using t_idx on t`;
  const parallel = `Limit
  ->  Sort
        ->  Finalize GroupAggregate
              ->  Gather Merge
                    ->  Partial HashAggregate
                          ->  Parallel Seq Scan on t`;
  for (const other of [b, parallel]) {
    const c = comparePlans(a, other);
    assert.deepEqual(c.matches.map(m => m.before.nodeType), ['Limit', 'Sort', 'Aggregate', 'Seq Scan']);
    assert.equal(c.changes.filter(m => m.reason === 'access').length, 2);
  }
});

test('a trigger on the same target persists despite a new input to ModifyTable', () => {
  const dml = `Delete on orders  (actual rows=0 loops=1)
  ->  Seq Scan on orders  (actual rows=1 loops=1)
Trigger audit on orders: time=10.000 calls=1
Execution Time: 12.000 ms`;
  const c = comparePlans(dml, dml.replace('Seq Scan', 'Hash Semi Join'));
  assert.ok(c.persistent.some(p => p.before.code === 'slow-trigger'));
  assert.deepEqual([c.resolved, c.introduced], [[], []]);
});

test('sort spills above a pruned Append persist only for overlapping partitions', () => {
  const sort = `Sort  (actual rows=100 loops=1)
  Sort Method: external merge  Disk: 6000kB`;
  const all = `${sort}
  ->  Append
        ->  Seq Scan on events_1
        ->  Seq Scan on events_2
        ->  Seq Scan on events_3`;
  const some = `${sort}
  ->  Append
        ->  Seq Scan on events_2 events_1
        ->  Seq Scan on events_3 events_2`;
  const one = `${sort}
  ->  Seq Scan on events_3 events`;
  for (const after of [some, one]) {
    const c = comparePlans(all, after);
    assert.ok(c.persistent.some(m => m.before.code === 'disk-spill'));
    assert.deepEqual([c.resolved, c.introduced], [[], []]);
  }
  const other = all.replace('events_1', 'events_4 events_1')
    .replace('on events_2', 'on events_5 events_2').replace('on events_3', 'on events_6 events_3');
  assert.equal(comparePlans(all, other).matches.length, 0);
});

test('multiword CTE names preserve the producer and shared work across formats', () => {
  const stats = (hits: number) => ({ 'Actual Rows': 1, 'Actual Loops': 1, 'Shared Hit Blocks': hits });
  for (const name of ['stage one', 'stage "two"', 'stage.three']) {
    const json = { Plan: { 'Node Type': 'Limit', ...stats(111), Plans: [
      { 'Node Type': 'Seq Scan', 'Relation Name': 't', 'Subplan Name': 'CTE ' + name,
        'Parent Relationship': 'InitPlan', ...stats(100) },
      { 'Node Type': 'CTE Scan', 'CTE Name': name, Alias: name, ...stats(110) },
    ] } };
    const c = comparePlans(json, jsonToText(json));
    assert.equal(c.matches.length, 3);
    assert.deepEqual(c.changes, []);
    assert.equal(c.matches.reduce((sum, m) => sum + m.after.exclusiveBuffers.shared.hit, 0), 111);
  }
});

test('parallel and merge append strategies keep the same enclosing spill', () => {
  const sort = `Sort  (actual rows=50 loops=1)
  Sort Method: external merge  Disk: 6000kB`;
  const serial = `${sort}
  ->  Append
        ->  Seq Scan on events_p1 events_1
        ->  Seq Scan on events_p2 events_2`;
  const parallel = `${sort}
  ->  Gather
        ->  Parallel Append
              ->  Parallel Seq Scan on events_p2 events_1
              ->  Parallel Seq Scan on events_p1 events_2`;
  for (const b of [parallel, serial.replace('Append', 'Merge Append')]) {
    const c = comparePlans(serial, b);
    assert.equal(c.matches.length, 4);
    assert.ok(c.changes.some(m => m.before?.nodeType === 'Append' && m.reason === 'access'));
    assert.ok(c.persistent.some(m => m.before.code === 'disk-spill'));
    assert.deepEqual([c.resolved, c.introduced], [[], []]);
  }
});

test('bitmap heap scope does not absorb an independent bitmap subplan', () => {
  const before = `Bitmap Heap Scan on a
  ->  Bitmap Index Scan on a_idx
  SubPlan 1
    ->  Bitmap Heap Scan on b
          ->  Bitmap Index Scan on b_idx`;
  const after = `Index Scan using a_idx on a
  SubPlan 1
    ->  Bitmap Heap Scan on b
          ->  Bitmap Index Scan on b_idx`;
  const c = comparePlans(before, after);
  assert.deepEqual(c.matches.map(m => m.before.displayTitle),
    ['Bitmap Heap Scan on a', 'Bitmap Heap Scan on b', 'Bitmap Index Scan on b_idx']);
});

test('foreign joins retain relation identity and expose SQL changes only in the viewer', () => {
  const plan = (relations: string, sql: string) => ({ Plan: {
    'Node Type': 'Foreign Scan', Operation: 'Select', Relations: relations, 'Remote SQL': sql
  } });
  const a = plan('(orders) INNER JOIN (customers)', 'SELECT id FROM orders WHERE id = 17');
  const b = plan('(products) INNER JOIN (regions)', 'SELECT id FROM products');
  assert.equal(comparePlans(a, b).matches.length, 0);
  assert.equal(comparePlans(jsonToText(a), jsonToText(b)).matches.length, 0);
  assert.deepEqual(comparePlans(a, jsonToText(a)).changes, []);
  const c = comparePlans(a, jsonToText(a).replace('17', '19'));
  assert.equal(c.changes[0]?.conditions?.[0]?.label, 'Remote SQL');
  assert.doesNotMatch(formatComparisonForLLM(c), /SELECT id/);
  const foreign = { Plan: { 'Node Type': 'Foreign Scan', Operation: 'Update', 'Relation Name': 'items' } };
  assert.deepEqual(comparePlans(foreign, 'Foreign Update on items').changes, []);
  assert.equal(comparePlans(foreign, 'Foreign Scan on items').changes[0]?.reason, 'access');
  const xml = { Plan: { 'Node Type': 'Table Function Scan', 'Table Function Name': 'xmltable', Alias: 't' } };
  assert.deepEqual(comparePlans(xml, 'Table Function Scan on "xmltable" t').changes, []);
});

test('a single trigger target can be inferred from a write inside a CTE', () => {
  const before = `Aggregate  (actual rows=1 loops=1)
  CTE d
    ->  Delete on orders  (actual rows=1 loops=1)
  ->  CTE Scan on d  (actual rows=1 loops=1)
Trigger audit: time=10.000 calls=1
Execution Time: 12.000 ms`;
  const c = comparePlans(before, before.replace('audit:', 'audit on orders:'));
  assert.ok(c.persistent.some(p => p.before.code === 'slow-trigger'));
  assert.deepEqual([c.resolved, c.introduced], [[], []]);
});
