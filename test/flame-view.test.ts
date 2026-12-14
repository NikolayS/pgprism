import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePlan } from '../src/parser';
import { PGPRISM_CSS } from '../src/styles';
import type { MetricMode } from '../src/types';
import { renderFlameView } from '../src/ui/view-flame';

interface MiniFlameNode {
  tagName: string;
  className: string;
  attributes: Map<string, string>;
  style: Record<string, string>;
  children: MiniFlameNode[];
  rawText: string;
  setAttribute(k: string, v: string): void;
  getAttribute(k: string): string | null;
  appendChild(ch: MiniFlameNode): MiniFlameNode;
  addEventListener(): void;
}

function makeMiniNode(tagName: string, rawText = ''): MiniFlameNode {
  const styleObj: Record<string, string> = {};
  Object.defineProperty(styleObj, 'setProperty', {
    value: (k: string, v: string) => {
      styleObj[k] = v;
    },
  });
  return {
    tagName: tagName.toUpperCase(),
    className: '',
    attributes: new Map(),
    style: styleObj,
    children: [],
    rawText,
    setAttribute(k: string, v: string) {
      this.attributes.set(k, v);
      if (k === 'class') this.className = v;
    },
    getAttribute(k: string) {
      return this.attributes.get(k) ?? null;
    },
    appendChild(ch: MiniFlameNode) {
      this.children.push(ch);
      return ch;
    },
    addEventListener() {},
  };
}

function withMiniDoc<T>(fn: () => T): T {
  const prevDoc = (globalThis as { document?: Document }).document;
  (globalThis as { document?: Document }).document = {
    createElement(tag: string) {
      return makeMiniNode(tag);
    },
    createTextNode(txt: string) {
      return makeMiniNode('#text', txt);
    },
  } as unknown as Document;
  try {
    return fn();
  } finally {
    if (prevDoc === undefined) delete (globalThis as { document?: Document }).document;
    else (globalThis as { document?: Document }).document = prevDoc;
  }
}

function collectText(node: MiniFlameNode): string {
  if (node.tagName === '#TEXT') return node.rawText;
  return node.children.map(collectText).join('');
}

function findFirst(node: MiniFlameNode, pred: (n: MiniFlameNode) => boolean): MiniFlameNode | undefined {
  if (pred(node)) return node;
  for (const ch of node.children) {
    const hit = findFirst(ch, pred);
    if (hit) return hit;
  }
  return undefined;
}

function renderAxis(planInput: string | unknown, metric: MetricMode): { className: string; labels: string[] } {
  return withMiniDoc(() => {
    const parsed = parsePlan(planInput);
    const root = renderFlameView(parsed, {
      selectedId: null,
      metric,
      search: '',
      hotOnly: false,
      hideUnused: false,
      onSelect: () => {},
    }) as unknown as MiniFlameNode;
    const ticks = findFirst(root, (n) => n.className.split(/\s+/).includes('pgp-flame-ticks'));
    assert.ok(ticks, `expected .pgp-flame-ticks for metric=${metric}`);
    return {
      className: ticks.className,
      labels: ticks.children.map(collectText),
    };
  });
}

test('Flame view renders muted status label instead of 0/50%/0 when metric data is absent', () => {
  const noIoOrDiskPlan = `Seq Scan on users  (cost=0.00..25.00 rows=100 width=16) (actual time=0.010..1.250 rows=100 loops=1)
  Buffers: shared hit=12
Planning Time: 0.100 ms
Execution Time: 1.300 ms`;

  const ioEmpty = renderAxis(noIoOrDiskPlan, 'ioTime');
  assert.ok(ioEmpty.className.includes('pgp-flame-ticks-empty'));
  assert.deepEqual(ioEmpty.labels, ['No I/O timing data (track_io_timing)']);
  assert.ok(!ioEmpty.labels.includes('50%'));
  assert.ok(!ioEmpty.labels.includes('0'));

  const diskEmpty = renderAxis(noIoOrDiskPlan, 'diskReads');
  assert.ok(diskEmpty.className.includes('pgp-flame-ticks-empty'));
  assert.deepEqual(diskEmpty.labels, ['0 B disk reads']);
  assert.ok(!diskEmpty.labels.includes('50%'));

  const noBuffersPlan = `Seq Scan on users  (cost=0.00..25.00 rows=100 width=16) (actual time=0.010..1.250 rows=100 loops=1)
Execution Time: 1.300 ms`;
  const buffersEmpty = renderAxis(noBuffersPlan, 'buffers');
  assert.ok(buffersEmpty.className.includes('pgp-flame-ticks-empty'));
  assert.deepEqual(buffersEmpty.labels, ['No BUFFERS data']);
  assert.ok(!buffersEmpty.labels.includes('50%'));
});

test('Flame view renders 0, 50%, and end ticks when metric data is present', () => {
  const withIoPlan = `Seq Scan on events  (cost=0.00..120.00 rows=500 width=16) (actual time=0.100..20.000 rows=500 loops=1)
  Buffers: shared hit=80 read=20
  I/O Timings: shared read=12.500
Execution Time: 20.500 ms`;

  const ioTicks = renderAxis(withIoPlan, 'ioTime');
  assert.equal(ioTicks.className, 'pgp-flame-ticks');
  assert.deepEqual(ioTicks.labels, ['0', '50%', '12.50 ms']);

  const timeTicks = renderAxis(withIoPlan, 'exclusiveTime');
  assert.equal(timeTicks.className, 'pgp-flame-ticks');
  assert.deepEqual(timeTicks.labels, ['0', '50%', '20.50 ms']);

  const bufTicks = renderAxis(withIoPlan, 'buffers');
  assert.equal(bufTicks.className, 'pgp-flame-ticks');
  assert.deepEqual(bufTicks.labels, ['0', '50%', '800 KiB']);

  const diskTicks = renderAxis(withIoPlan, 'diskReads');
  assert.equal(diskTicks.className, 'pgp-flame-ticks');
  assert.deepEqual(diskTicks.labels, ['0', '50%', '160 KiB']);

  // Child-only I/O timing (effectiveTotalIoMs === 0, maxNodeIoMs > 0) still shows real axis ticks
  const childOnlyIo = [
    {
      Plan: {
        'Node Type': 'Limit',
        'Parallel Aware': false,
        'Startup Cost': 0,
        'Total Cost': 10,
        'Plan Rows': 1,
        'Plan Width': 8,
        'Actual Startup Time': 0.1,
        'Actual Total Time': 5,
        'Actual Rows': 1,
        'Actual Loops': 1,
        Plans: [
          {
            'Node Type': 'Seq Scan',
            'Parent Relationship': 'Outer',
            'Parallel Aware': false,
            'Relation Name': 'items',
            Alias: 'items',
            'Startup Cost': 0,
            'Total Cost': 10,
            'Plan Rows': 1,
            'Plan Width': 8,
            'Actual Startup Time': 0.1,
            'Actual Total Time': 4.9,
            'Actual Rows': 1,
            'Actual Loops': 1,
            'Shared Read Blocks': 4,
            'Shared I/O Read Time': 3.5,
          },
        ],
      },
      'Execution Time': 5.1,
    },
  ];
  const childIoTicks = renderAxis(childOnlyIo, 'ioTime');
  assert.equal(childIoTicks.className, 'pgp-flame-ticks');
  assert.deepEqual(childIoTicks.labels, ['0', '50%', '3.50 ms']);

  const singularRowsTicks = renderAxis(childOnlyIo, 'rows');
  assert.deepEqual(singularRowsTicks.labels, ['0', '50%', '1 row']);
});

test('Flame view CSS uses fixed value column widths so bar tracks stay aligned', () => {
  assert.match(
    PGPRISM_CSS,
    /\.pgp-flame-axis\s*\{[^}]*grid-template-columns:\s*minmax\(150px,\s*34%\)\s+minmax\(120px,\s*1fr\)\s+128px;/
  );
  assert.match(
    PGPRISM_CSS,
    /\.pgp-flame-row\s*\{[^}]*grid-template-columns:\s*minmax\(150px,\s*34%\)\s+minmax\(120px,\s*1fr\)\s+128px;/
  );
  assert.match(
    PGPRISM_CSS,
    /@container\s*\(max-width:\s*600px\)\s*\{[\s\S]*?\.pgp-flame-axis,\s*\.pgp-flame-row\s*\{[^}]*grid-template-columns:\s*minmax\(110px,\s*42%\)\s+minmax\(70px,\s*1fr\)\s+92px;/
  );
  assert.doesNotMatch(PGPRISM_CSS, /minmax\(96px,\s*auto\)/);
});
