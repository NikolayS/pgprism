import test from 'node:test';
import assert from 'node:assert/strict';
import { diagnosePlan } from '../src/diagnostics';
import { parsePlan } from '../src/parser';
import { blocksToBytes, formatBlocks, formatBytes, formatFactor } from '../src/units';
import { DISK_SPILLS_PLAN, MOVIES_SEQ_SCANS_PLAN } from './sample-plans-fixture';

test('IEC binary units and 8 KiB block formatting', () => {
  assert.equal(blocksToBytes(1), 8192);
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBlocks(1), '8 KiB');
  assert.equal(formatBlocks(128), '1 MiB');
  assert.equal(formatBlocks(94304), '737 MiB');
  assert.equal(formatBlocks(131072), '1 GiB');
  assert.equal(formatFactor(351449.97), '351,450×');
  assert.equal(formatFactor(3.25), '3.3×');
});

test('Diagnostics engine flags spills, lossy bitmaps, disabled nodes, misestimates, and filter discards', () => {
  const spills = diagnosePlan(parsePlan(DISK_SPILLS_PLAN));
  assert.ok(spills.some((d) => d.code === 'row-misestimate' && d.severity === 'high'));
  assert.ok(spills.some((d) => d.code === 'disk-spill' && d.severity === 'high'));
  const seqScans = diagnosePlan(parsePlan(MOVIES_SEQ_SCANS_PLAN));
  assert.ok(seqScans.some((d) => d.code === 'filter-discard' && d.severity === 'high'));

  // Synthetic test with disk spill, lossy bitmap, disabled node, worker shortfall, heap fetches, JIT
  const tricky = [
    {
      Plan: {
        'Node Type': 'Gather',
        'Parallel Aware': false,
        'Workers Planned': 4,
        'Workers Launched': 1,
        'Startup Cost': 0,
        'Total Cost': 1000,
        'Plan Rows': 100,
        'Plan Width': 8,
        'Actual Startup Time': 1,
        'Actual Total Time': 100,
        'Actual Rows': 100,
        'Actual Loops': 1,
        'Temp Read Blocks': 500,
        'Temp Written Blocks': 500,
        Plans: [
          {
            'Node Type': 'Bitmap Heap Scan',
            'Parent Relationship': 'Outer',
            'Parallel Aware': true,
            'Relation Name': 'events',
            Alias: 'events',
            'Startup Cost': 0,
            'Total Cost': 500,
            'Plan Rows': 10,
            'Plan Width': 8,
            'Actual Startup Time': 1,
            'Actual Total Time': 50,
            'Actual Rows': 1000,
            'Actual Loops': 2,
            'Exact Heap Blocks': 10,
            'Lossy Heap Blocks': 400,
            Disabled: true,
            'Shared Read Blocks': 2000,
            'Shared I/O Read Time': 60,
          },
          {
            'Node Type': 'Index Only Scan',
            'Parent Relationship': 'Inner',
            'Parallel Aware': false,
            'Index Name': 'events_pkey',
            'Relation Name': 'events',
            Alias: 'e2',
            'Startup Cost': 0,
            'Total Cost': 10,
            'Plan Rows': 5,
            'Plan Width': 8,
            'Actual Startup Time': 0.1,
            'Actual Total Time': 2,
            'Actual Rows': 100,
            'Actual Loops': 1,
            'Heap Fetches': 100,
          },
        ],
      },
      JIT: {
        Functions: 12,
        Options: { Inlining: true, Optimization: true, Expressions: true, Deforming: true },
        Timing: { Generation: 2, Inlining: 10, Optimization: 25, Emission: 8, Total: 45 },
      },
      'Execution Time': 105,
    },
  ];
  const p2 = parsePlan(tricky);
  const d2 = diagnosePlan(p2);
  const codes = new Set(d2.map((d) => d.code));
  assert.ok(codes.has('disabled-node'));
  assert.ok(codes.has('disk-spill'));
  assert.ok(codes.has('lossy-bitmap'));
  assert.ok(codes.has('worker-shortfall'));
  assert.ok(codes.has('shared-reads'));
  assert.ok(codes.has('heap-fetches'));
  assert.ok(codes.has('jit-overhead'));
  assert.ok(codes.has('row-misestimate'));

  const noBufPlan = [
    {
      Plan: {
        'Node Type': 'Seq Scan',
        'Parallel Aware': false,
        'Relation Name': 'users',
        Alias: 'u',
        'Startup Cost': 0,
        'Total Cost': 10,
        'Plan Rows': 100,
        'Plan Width': 8,
        'Actual Startup Time': 0.01,
        'Actual Total Time': 0.5,
        'Actual Rows': 100,
        'Actual Loops': 1,
      },
      'Execution Time': 0.6,
    },
  ];
  assert.ok(diagnosePlan(parsePlan(noBufPlan)).some((d) => d.code === 'no-buffers'));
});

test('Diagnostics suppresses false-positive row-misestimate on Limit-capped Sort and top-N heapsort', () => {
  const limitTopN = [
    {
      Plan: {
        'Node Type': 'Limit',
        'Parallel Aware': false,
        'Startup Cost': 2500,
        'Total Cost': 2500.5,
        'Plan Rows': 50,
        'Plan Width': 16,
        'Actual Startup Time': 12,
        'Actual Total Time': 12.1,
        'Actual Rows': 50,
        'Actual Loops': 1,
        'Shared Hit Blocks': 400,
        Plans: [
          {
            'Node Type': 'Sort',
            'Parent Relationship': 'Outer',
            'Parallel Aware': false,
            'Startup Cost': 2500,
            'Total Cost': 2750,
            'Plan Rows': 100000,
            'Plan Width': 16,
            'Actual Startup Time': 12,
            'Actual Total Time': 12.05,
            'Actual Rows': 50,
            'Actual Loops': 1,
            'Sort Key': ['created_at DESC'],
            'Sort Method': 'top-N heapsort',
            'Sort Space Used': 29,
            'Sort Space Type': 'Memory',
            'Shared Hit Blocks': 400,
            Plans: [
              {
                'Node Type': 'Seq Scan',
                'Parent Relationship': 'Outer',
                'Parallel Aware': false,
                'Relation Name': 'events',
                Alias: 'events',
                'Startup Cost': 0,
                'Total Cost': 1500,
                'Plan Rows': 100000,
                'Plan Width': 16,
                'Actual Startup Time': 0.01,
                'Actual Total Time': 8,
                'Actual Rows': 100000,
                'Actual Loops': 1,
                'Shared Hit Blocks': 400,
              },
            ],
          },
        ],
      },
      'Execution Time': 12.2,
    },
  ];
  const topNDiags = diagnosePlan(parsePlan(limitTopN));
  assert.equal(
    topNDiags.filter((d) => d.code === 'row-misestimate').length,
    0,
    `expected no row-misestimate for Limit -> top-N heapsort, got: ${JSON.stringify(topNDiags)}`
  );

  // Limit -> Incremental Sort (overestimated because Limit stops early) is also suppressed
  const limitIncrementalSort = [
    {
      Plan: {
        'Node Type': 'Limit',
        'Parallel Aware': false,
        'Startup Cost': 1,
        'Total Cost': 50,
        'Plan Rows': 50,
        'Plan Width': 8,
        'Actual Startup Time': 0.5,
        'Actual Total Time': 2,
        'Actual Rows': 50,
        'Actual Loops': 1,
        'Shared Hit Blocks': 10,
        Plans: [
          {
            'Node Type': 'Incremental Sort',
            'Parent Relationship': 'Outer',
            'Parallel Aware': false,
            'Startup Cost': 1,
            'Total Cost': 1000,
            'Plan Rows': 10000,
            'Plan Width': 8,
            'Actual Startup Time': 0.5,
            'Actual Total Time': 1.9,
            'Actual Rows': 50,
            'Actual Loops': 1,
            'Sort Key': ['a', 'b'],
            'Presorted Key': ['a'],
            'Shared Hit Blocks': 10,
          },
        ],
      },
      'Execution Time': 2.1,
    },
  ];
  assert.equal(
    diagnosePlan(parsePlan(limitIncrementalSort)).filter((d) => d.code === 'row-misestimate').length,
    0
  );

  // Non-Limit quicksort overestimation still fires row-misestimate
  const regularSort = [
    {
      Plan: {
        'Node Type': 'Sort',
        'Parallel Aware': false,
        'Startup Cost': 100,
        'Total Cost': 200,
        'Plan Rows': 100000,
        'Plan Width': 8,
        'Actual Startup Time': 5,
        'Actual Total Time': 10,
        'Actual Rows': 50,
        'Actual Loops': 1,
        'Sort Key': ['a'],
        'Sort Method': 'quicksort',
        'Sort Space Used': 25,
        'Sort Space Type': 'Memory',
        'Shared Hit Blocks': 20,
      },
      'Execution Time': 10.1,
    },
  ];
  assert.equal(
    diagnosePlan(parsePlan(regularSort)).filter((d) => d.code === 'row-misestimate').length,
    1
  );

  // Limit -> Sort underestimation still fires row-misestimate
  const limitUnderestimatedSort = [
    {
      Plan: {
        'Node Type': 'Limit',
        'Parallel Aware': false,
        'Startup Cost': 1,
        'Total Cost': 10,
        'Plan Rows': 50,
        'Plan Width': 8,
        'Actual Startup Time': 1,
        'Actual Total Time': 5,
        'Actual Rows': 50,
        'Actual Loops': 1,
        'Shared Hit Blocks': 10,
        Plans: [
          {
            'Node Type': 'Sort',
            'Parent Relationship': 'Outer',
            'Parallel Aware': false,
            'Startup Cost': 1,
            'Total Cost': 10,
            'Plan Rows': 1,
            'Plan Width': 8,
            'Actual Startup Time': 1,
            'Actual Total Time': 4.9,
            'Actual Rows': 50,
            'Actual Loops': 1,
            'Sort Method': 'top-N heapsort',
            'Shared Hit Blocks': 10,
          },
        ],
      },
      'Execution Time': 5.1,
    },
  ];
  const underDiags = diagnosePlan(parsePlan(limitUnderestimatedSort)).filter((d) => d.code === 'row-misestimate');
  assert.equal(underDiags.length, 1);
  assert.equal(underDiags[0]!.detail, 'Expected 1 row total, got 50.');
});

test('Diagnostics suppresses 1-vs-0 noise, caps small zero-row estimates at low severity, and pluralizes rows', () => {
  const makeScan = (planRows: number, actualRows: number) => [
    {
      Plan: {
        'Node Type': 'Index Scan',
        'Parallel Aware': false,
        'Index Name': 'users_email_idx',
        'Relation Name': 'users',
        Alias: 'users',
        'Startup Cost': 0.42,
        'Total Cost': 8.44,
        'Plan Rows': planRows,
        'Plan Width': 16,
        'Actual Startup Time': 0.05,
        'Actual Total Time': 10,
        'Actual Rows': actualRows,
        'Actual Loops': 1,
        'Shared Hit Blocks': 4,
      },
      'Execution Time': 10.1,
    },
  ];

  // Estimated 1, Actual 0 -> suppressed (Postgres floors planner estimates at 1 row)
  assert.equal(
    diagnosePlan(parsePlan(makeScan(1, 0))).filter((d) => d.code === 'row-misestimate').length,
    0
  );

  // Estimated 25, Actual 0 -> low severity (not escalated to high by Infinity) + accurate pluralization
  const est25 = diagnosePlan(parsePlan(makeScan(25, 0))).filter((d) => d.code === 'row-misestimate');
  assert.equal(est25.length, 1);
  assert.equal(est25[0]!.severity, 'low');
  assert.equal(est25[0]!.title, 'Estimated 25 rows, returned 0');
  assert.equal(est25[0]!.detail, 'Expected 25 rows total, got 0.');
  assert.equal(est25[0]!.metric, '25 vs 0');

  // Estimated 1, Actual 500 -> singular "1 row" in detail
  const est1Under = diagnosePlan(parsePlan(makeScan(1, 500))).filter((d) => d.code === 'row-misestimate');
  assert.equal(est1Under.length, 1);
  assert.equal(est1Under[0]!.detail, 'Expected 1 row total, got 500.');

  // Estimated 500, Actual 0 with high share -> still high severity
  const est500 = diagnosePlan(parsePlan(makeScan(500, 0))).filter((d) => d.code === 'row-misestimate');
  assert.equal(est500.length, 1);
  assert.equal(est500[0]!.severity, 'high');
  assert.equal(est500[0]!.title, 'Estimated 500 rows, returned 0');
});
