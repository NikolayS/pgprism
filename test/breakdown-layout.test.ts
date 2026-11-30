import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parsePlan } from '../src/parser';
import { PGPRISM_CSS } from '../src/styles';
import { renderBreakdownPanel } from '../src/ui/view-breakdown';

const PARTITIONED_SCHEMA_PLAN = `Limit  (cost=2.27..10.14 rows=4 width=38) (actual time=3.431..6.871 rows=1209 loops=1)
  Buffers: shared hit=1192 read=14
  I/O Timings: shared read=5.473
  ->  Merge Append  (cost=2.27..10.14 rows=4 width=38) (actual time=3.430..6.754 rows=1209 loops=1)
        Sort Key: n_1.normalized_name USING ~<~
        Buffers: shared hit=1192 read=14
        I/O Timings: shared read=5.473
        ->  Index Only Scan using entity_names_g00000000_p0_fcl5_fwd_idx on entity_search.entity_names_g00000000_p0 n_1  (cost=0.56..2.79 rows=1 width=38) (actual time=0.805..1.753 rows=279 loops=1)
              Heap Fetches: 0
              Buffers: shared hit=275 read=3
        ->  Index Only Scan using entity_names_g00000000_p1_fcl5_fwd_idx on entity_search.entity_names_g00000000_p1 n_2  (cost=0.56..2.78 rows=1 width=38) (actual time=1.400..1.652 rows=313 loops=1)
              Heap Fetches: 0
              Buffers: shared hit=312 read=4
        ->  Index Only Scan using entity_names_g00000000_p2_fcl5_fwd_idx on entity_search.entity_names_g00000000_p2 n_3  (cost=0.56..2.79 rows=1 width=38) (actual time=0.650..1.646 rows=313 loops=1)
              Heap Fetches: 0
              Buffers: shared hit=308 read=4
        ->  Index Only Scan using entity_names_g00000000_p3_fcl5_fwd_idx on entity_search.entity_names_g00000000_p3 n_4  (cost=0.56..1.69 rows=1 width=38) (actual time=0.574..1.474 rows=304 loops=1)
              Heap Fetches: 0
              Buffers: shared hit=297 read=3
Planning Time: 0.808 ms
Execution Time: 6.979 ms`;

const EXTREME_LONG_RELATION_PLAN = `Limit  (cost=2.27..10.14 rows=4 width=38) (actual time=3.431..6.871 rows=1209 loops=1)
  Buffers: shared hit=1192 read=14
  ->  Merge Append  (cost=2.27..10.14 rows=4 width=38) (actual time=3.430..6.754 rows=1209 loops=1)
        Buffers: shared hit=1192 read=14
        ->  Index Only Scan using enterprise_analytics_idx_01 on enterprise_analytics_prod.customer_verification_entity_names_generation_00000000_p0 n_1  (cost=0.56..2.79 rows=1 width=38) (actual time=0.805..1.753 rows=279 loops=1)
              Buffers: shared hit=275 read=3
        ->  Parallel Bitmap Heap Scan on enterprise_analytics_prod.customer_verification_entity_names_generation_00000000_p1 n_2  (cost=0.56..2.78 rows=1 width=38) (actual time=1.400..1.652 rows=313 loops=1)
              Buffers: shared hit=312 read=4
        ->  Seq Scan on superlongunbrokenschemanamewithoutdelimiters.superlongunbrokentablename000000000000000000000000000000 n_3  (cost=0.56..1.69 rows=1 width=38) (actual time=0.574..1.474 rows=304 loops=1)
              Buffers: shared hit=297 read=3
Planning Time: 0.808 ms
Execution Time: 6.979 ms`;

interface MiniNode {
  tagName: string;
  className: string;
  attributes: Map<string, string>;
  children: MiniNode[];
  rawText: string;
  listeners: Map<string, Array<() => void>>;
  setAttribute(k: string, v: string): void;
  getAttribute(k: string): string | null;
  appendChild(ch: MiniNode): MiniNode;
  addEventListener(type: string, fn: () => void): void;
}

function makeMiniNode(tagName: string, rawText = ''): MiniNode {
  return {
    tagName: tagName.toUpperCase(),
    className: '',
    attributes: new Map(),
    children: [],
    rawText,
    listeners: new Map(),
    setAttribute(k: string, v: string) {
      this.attributes.set(k, v);
      if (k === 'class') this.className = v;
    },
    getAttribute(k: string) {
      return this.attributes.get(k) ?? null;
    },
    appendChild(ch: MiniNode) {
      this.children.push(ch);
      return ch;
    },
    addEventListener(type: string, fn: () => void) {
      const arr = this.listeners.get(type) ?? [];
      arr.push(fn);
      this.listeners.set(type, arr);
    },
  };
}

function collectText(node: MiniNode): string {
  if (node.tagName === '#TEXT') return node.rawText;
  return node.children.map(collectText).join('');
}

function findAll(node: MiniNode, pred: (n: MiniNode) => boolean): MiniNode[] {
  const out: MiniNode[] = [];
  if (pred(node)) out.push(node);
  for (const ch of node.children) out.push(...findAll(ch, pred));
  return out;
}

test('renderBreakdownPanel wraps tables for containment and inserts <wbr> break points without altering text', () => {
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
    const parsed = parsePlan(PARTITIONED_SCHEMA_PLAN);
    const jumped: string[] = [];
    const panel = renderBreakdownPanel(parsed, (id) => jumped.push(id)) as unknown as MiniNode;

    assert.equal(panel.className, 'pgp-breakdown');
    const cols = findAll(panel, (n) => n.className === 'pgp-bd-col');
    assert.equal(cols.length, 2);

    const wraps = findAll(panel, (n) => n.className === 'pgp-bd-table-wrap');
    assert.equal(wraps.length, 2);
    for (const w of wraps) {
      assert.equal(w.children.length, 1);
      assert.equal(w.children[0]!.className, 'pgp-bd-table');
    }

    // Long schema-qualified identifiers get <wbr> opportunities while preserving exact textContent
    const relCol = cols[0]!;
    const relTitles = findAll(relCol, (n) => n.className === 'pgp-node-title');
    assert.equal(relTitles.length, 4);
    assert.equal(collectText(relTitles[0]!), 'entity_search.entity_names_g00000000_p0');
    assert.ok(findAll(relTitles[0]!, (n) => n.tagName === 'WBR').length >= 4);

    // Plain operator labels without dots/underscores stay clean text nodes
    const opCol = cols[1]!;
    const opTitles = findAll(opCol, (n) => n.className === 'pgp-node-title');
    assert.equal(collectText(opTitles[0]!), 'Index Only Scan');
    assert.equal(findAll(opTitles[0]!, (n) => n.tagName === 'WBR').length, 0);

    // Row tooltip includes full relation name and click jumps to hottest node
    const firstRelRow = findAll(relCol, (n) => n.tagName === 'TR')[1]!;
    assert.match(firstRelRow.getAttribute('title') ?? '', /entity_search\.entity_names_g00000000_p0/);
    for (const fn of firstRelRow.listeners.get('click') ?? []) fn();
    assert.equal(jumped.length, 1);
    assert.equal(jumped[0], parsed.byRelation[0]!.hottestNodeId);
  } finally {
    if (prevDoc === undefined) delete (globalThis as { document?: Document }).document;
    else (globalThis as { document?: Document }).document = prevDoc;
  }

  // Stylesheet invariants: flex wrap, zero-min containment, scroll wrapper, and identifier wrapping
  assert.match(PGPRISM_CSS, /\.pgp-bd-grid\s*\{[^}]*display:\s*flex;[^}]*flex-wrap:\s*wrap;/);
  assert.match(PGPRISM_CSS, /\.pgp-bd-col\s*\{[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/);
  assert.match(PGPRISM_CSS, /\.pgp-bd-table-wrap\s*\{[^}]*overflow-x:\s*auto;/);
  assert.match(PGPRISM_CSS, /\.pgp-bd-table\s+td:first-child\s*\{[^}]*overflow-wrap:\s*anywhere;/);
});

function findChromeBinary(): string | null {
  const explicit = process.env.CHROME_PATH;
  if (explicit && existsSync(explicit)) return explicit;

  const fixed = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
  ];
  for (const p of fixed) {
    if (existsSync(p)) return p;
  }

  const pathDirs = (process.env.PATH ?? '').split(process.platform === 'win32' ? ';' : ':').filter(Boolean);
  for (const dir of pathDirs) {
    for (const bin of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
      const full = join(dir, bin);
      if (existsSync(full)) return full;
    }
  }
  return null;
}

interface LayoutSample {
  planName: string;
  theme: string;
  width: number;
  colCount: number;
  stacked: boolean;
  colOverlapX: number;
  colOverlapY: number;
  tableOverlapX: number;
  tableOverlapY: number;
  wrapEscapesRoot: number[];
  tableEscapesCol: number[];
  hScroll: number[];
  minFirstCellWidth: number;
  relLabels: string[];
  opLabels: string[];
}

test('Breakdown tables never overlap or escape their container across widths and themes', (t) => {
  const chrome = findChromeBinary();
  if (!chrome) {
    t.skip('No Chrome/Chromium binary available for real-browser layout verification');
    return;
  }

  const bundlePath = resolve('dist/pgprism.iife.js');
  if (!existsSync(bundlePath)) {
    t.skip('dist/pgprism.iife.js not built yet');
    return;
  }

  const bundleJs = readFileSync(bundlePath, 'utf8').replace(/<\/script>/gi, '<\\/script>');
  const workDir = mkdtempSync(join(tmpdir(), 'pgprism-bd-layout-'));
  const profileDir = join(workDir, 'profile');
  const htmlPath = join(workDir, 'harness.html');

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { margin: 0; padding: 16px; background: #fff; font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif; }
    #wrap { margin: 0 auto; }
  </style>
</head>
<body>
  <div id="wrap"></div>
  <pre id="results"></pre>
  <script>${bundleJs}</script>
  <script>
    const plans = ${JSON.stringify([
      { name: 'partitioned', text: PARTITIONED_SCHEMA_PLAN },
      { name: 'extreme', text: EXTREME_LONG_RELATION_PLAN },
    ])};
    const themes = ['light', 'dark'];
    const widths = [375, 600, 640, 800, 960, 1020, 1280];
    const wrap = document.getElementById('wrap');
    const out = [];

    function overlap2d(a, b) {
      const ox = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
      const oy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
      return [Math.round(ox * 10) / 10, Math.round(oy * 10) / 10];
    }

    for (const plan of plans) {
      for (const theme of themes) {
        wrap.innerHTML = '';
        const el = document.createElement('pg-plan');
        el.setAttribute('theme', theme);
        el.setAttribute('metric', 'auto');
        wrap.appendChild(el);
        el.plan = plan.text;

        const sr = el.shadowRoot;
        const bdBtn = Array.from(sr.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Breakdown');
        bdBtn.click();

        for (const width of widths) {
          wrap.style.width = width + 'px';
          const rootR = sr.querySelector('.pgp-root').getBoundingClientRect();
          const cols = Array.from(sr.querySelectorAll('.pgp-bd-col'));
          const wraps = Array.from(sr.querySelectorAll('.pgp-bd-table-wrap'));
          const tables = Array.from(sr.querySelectorAll('.pgp-bd-table'));
          const colRects = cols.map((c) => c.getBoundingClientRect());
          const wrapRects = wraps.map((w) => w.getBoundingClientRect());
          const tblRects = tables.map((tbl) => tbl.getBoundingClientRect());

          const [colOverlapX, colOverlapY] = colRects.length >= 2 ? overlap2d(colRects[0], colRects[1]) : [0, 0];
          const [tableOverlapX, tableOverlapY] = tblRects.length >= 2 ? overlap2d(tblRects[0], tblRects[1]) : [0, 0];

          const firstCells = Array.from(sr.querySelectorAll('.pgp-bd-table tbody td:first-child'));
          const minFirstCellWidth = Math.round(Math.min(...firstCells.map((td) => td.getBoundingClientRect().width)) * 10) / 10;

          out.push({
            planName: plan.name,
            theme,
            width,
            colCount: cols.length,
            stacked: colRects.length >= 2 && colRects[1].top >= colRects[0].bottom - 0.5,
            colOverlapX,
            colOverlapY,
            tableOverlapX,
            tableOverlapY,
            wrapEscapesRoot: wrapRects.map((r) => Math.max(0, Math.round((r.right - rootR.right) * 10) / 10)),
            tableEscapesCol: tblRects.map((r, i) => Math.max(0, Math.round((r.right - colRects[i].right) * 10) / 10)),
            hScroll: wraps.map((w) => Math.max(0, w.scrollWidth - w.clientWidth)),
            minFirstCellWidth,
            relLabels: Array.from(tables[0].querySelectorAll('tbody td:first-child')).map((td) => td.textContent),
            opLabels: Array.from(tables[1].querySelectorAll('tbody td:first-child')).map((td) => td.textContent),
          });
        }
      }
    }
    document.getElementById('results').textContent = JSON.stringify(out);
  </script>
</body>
</html>`;

  writeFileSync(htmlPath, html, 'utf8');

  try {
    const dom = execFileSync(
      chrome,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-sandbox',
        '--disable-extensions',
        '--no-first-run',
        `--user-data-dir=${profileDir}`,
        '--window-size=1440,1200',
        '--dump-dom',
        `file://${htmlPath}`,
      ],
      { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }
    );

    const match = /<pre id="results">([\s\S]*?)<\/pre>/.exec(dom);
    assert.ok(match, 'Expected headless browser harness to populate #results');
    const jsonText = match[1]!
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
    const samples = JSON.parse(jsonText) as LayoutSample[];
    assert.equal(samples.length, 28);

    for (const s of samples) {
      const ctx = `${s.planName} (${s.theme}) @ ${s.width}px`;
      assert.equal(s.colCount, 2, `${ctx}: expected 2 breakdown sections`);

      // Zero 2D overlap between breakdown columns or tables
      assert.ok(
        s.colOverlapX <= 0.5 || s.colOverlapY <= 0.5,
        `${ctx}: breakdown columns overlapped (${s.colOverlapX}x${s.colOverlapY}px)`
      );
      assert.ok(
        s.tableOverlapX <= 0.5 || s.tableOverlapY <= 0.5,
        `${ctx}: breakdown tables overlapped (${s.tableOverlapX}x${s.tableOverlapY}px)`
      );

      // Neither table wrapper may escape the root card
      assert.deepEqual(
        s.wrapEscapesRoot.map((px) => (px <= 0.5 ? 0 : px)),
        [0, 0],
        `${ctx}: table wrapper escaped .pgp-root: ${JSON.stringify(s.wrapEscapesRoot)}`
      );

      // At >= 600px, tables fit inside their column with zero escape and zero horizontal scroll
      if (s.width >= 600) {
        assert.deepEqual(
          s.tableEscapesCol.map((px) => (px <= 0.5 ? 0 : px)),
          [0, 0],
          `${ctx}: table escaped its column: ${JSON.stringify(s.tableEscapesCol)}`
        );
        assert.deepEqual(
          s.hScroll.map((px) => (px <= 1 ? 0 : px)),
          [0, 0],
          `${ctx}: unexpected horizontal scroll at ${s.width}px: ${JSON.stringify(s.hScroll)}`
        );
      }

      // First column never crushed into unreadable narrow strips
      assert.ok(s.minFirstCellWidth >= 115, `${ctx}: first column too narrow (${s.minFirstCellWidth}px)`);

      // Exact full text preserved (no silent truncation / stray chars)
      if (s.planName === 'partitioned') {
        assert.ok(s.relLabels.includes('entity_search.entity_names_g00000000_p0'), `${ctx}: missing relation label`);
        assert.ok(s.opLabels.includes('Index Only Scan'), `${ctx}: missing operator label`);
      } else {
        assert.ok(
          s.relLabels.includes(
            'enterprise_analytics_prod.customer_verification_entity_names_generation_00000000_p0'
          ),
          `${ctx}: missing 83-char relation label`
        );
      }
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});
