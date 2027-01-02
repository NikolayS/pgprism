import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parsePlan } from '../src/parser';
import { PGPRISM_CSS } from '../src/styles';
import { formatBreakableLabel, renderBreakdownPanel } from '../src/ui/view-breakdown';
import { MOVIES_SEQ_SCANS_PLAN } from './sample-plans-fixture';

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

const SINGLE_SECTION_PLAN = `Result  (cost=0.00..0.01 rows=1 width=4) (actual time=0.002..0.003 rows=1 loops=1)
  Buffers: shared hit=1
Planning Time: 0.050 ms
Execution Time: 0.015 ms`;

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

function serializeWithWbr(parts: Array<Node | string>): string {
  return parts
    .map((p) => {
      if (typeof p === 'string') return p;
      const mn = p as unknown as MiniNode;
      return mn.tagName === 'WBR' ? '<wbr>' : collectText(mn);
    })
    .join('');
}

function findAll(node: MiniNode, pred: (n: MiniNode) => boolean): MiniNode[] {
  const out: MiniNode[] = [];
  if (pred(node)) out.push(node);
  for (const ch of node.children) out.push(...findAll(ch, pred));
  return out;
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

test('formatBreakableLabel places <wbr> at delimiter boundaries across edge cases', () => {
  withMiniDoc(() => {
    const cases: Array<[string, string]> = [
      ['entity_search.entity_names_g00000000_p0', 'entity_<wbr>search.<wbr>entity_<wbr>names_<wbr>g00000000_<wbr>p0'],
      ['public.users', 'public.<wbr>users'],
      ['Index Only Scan', 'Index Only Scan'],
      ['_migrations', '_migrations'],
      ['__private', '__private'],
      ['.hidden', '.hidden'],
      ['_tmp_stage.orders', '_tmp_<wbr>stage.<wbr>orders'],
      ['events_', 'events_'],
      ['schema.', 'schema.'],
      ['app__events', 'app__<wbr>events'],
      ['a..b', 'a..<wbr>b'],
      ['schema._tbl', 'schema.<wbr>_tbl'],
      ['', ''],
      ['_', '_'],
      ['.', '.'],
      ['__', '__'],
    ];

    for (const [input, expected] of cases) {
      const tokens = formatBreakableLabel(input);
      assert.equal(serializeWithWbr(tokens), expected, `unexpected <wbr> placement for ${JSON.stringify(input)}`);
      const plain = tokens
        .map((t) => (typeof t === 'string' ? t : ''))
        .join('');
      assert.equal(plain, input, `textContent altered for ${JSON.stringify(input)}`);
    }
  });
});

test('renderBreakdownPanel wraps tables for containment and handles 2-section, 1-section, and empty breakdowns', () => {
  withMiniDoc(() => {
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

    const relCol = cols[0]!;
    const relTitles = findAll(relCol, (n) => n.className === 'pgp-node-title');
    assert.equal(relTitles.length, 4);
    assert.equal(collectText(relTitles[0]!), 'entity_search.entity_names_g00000000_p0');
    assert.equal(findAll(relTitles[0]!, (n) => n.tagName === 'WBR').length, 5);

    const opCol = cols[1]!;
    const opTitles = findAll(opCol, (n) => n.className === 'pgp-node-title');
    assert.equal(collectText(opTitles[0]!), 'Index Only Scan');
    assert.equal(findAll(opTitles[0]!, (n) => n.tagName === 'WBR').length, 0);

    const firstRelRow = findAll(relCol, (n) => n.tagName === 'TR')[1]!;
    assert.match(firstRelRow.getAttribute('title') ?? '', /entity_search\.entity_names_g00000000_p0/);
    for (const fn of firstRelRow.listeners.get('click') ?? []) fn();
    assert.equal(jumped.length, 1);
    assert.equal(jumped[0], parsed.byRelation[0]!.hottestNodeId);

    // Single-section plan (no relation scans)
    const singleParsed = parsePlan(SINGLE_SECTION_PLAN);
    const singlePanel = renderBreakdownPanel(singleParsed, () => {}) as unknown as MiniNode;
    assert.equal(findAll(singlePanel, (n) => n.className === 'pgp-bd-col').length, 1);
    assert.equal(findAll(singlePanel, (n) => n.className === 'pgp-bd-table-wrap').length, 1);

    // Empty breakdown (neither relations nor node types)
    const emptyParsed = { ...singleParsed, byRelation: [], byNodeType: [] };
    const emptyPanel = renderBreakdownPanel(emptyParsed, () => {}) as unknown as MiniNode;
    assert.equal(findAll(emptyPanel, (n) => n.className === 'pgp-bd-col').length, 0);
  });

  // Stylesheet invariants: flex wrap, zero-min containment, scroll wrapper, and identifier wrapping
  assert.match(PGPRISM_CSS, /\.pgp-bd-grid\s*\{[^}]*display:\s*flex;/);
  assert.match(PGPRISM_CSS, /\.pgp-bd-grid\s*\{[^}]*flex-wrap:\s*wrap;/);
  assert.match(PGPRISM_CSS, /\.pgp-bd-col\s*\{[^}]*min-width:\s*0;/);
  assert.match(PGPRISM_CSS, /\.pgp-bd-col\s*\{[^}]*max-width:\s*100%;/);
  assert.match(PGPRISM_CSS, /\.pgp-bd-table-wrap\s*\{[^}]*overflow-x:\s*auto;/);
  assert.match(PGPRISM_CSS, /\.pgp-bd-table\s+td:first-child\s*\{[^}]*overflow-wrap:\s*anywhere;/);
});

function findChromeBinary(): string | null {
  const explicit = process.env.CHROME_PATH;
  if (explicit && existsSync(explicit)) return explicit;

  const fixed = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    // Prefer the direct Chrome ELF binary on Debian/Ubuntu over the /usr/bin/google-chrome
    // shell wrapper, which forks `cat` subshells that can outlive the browser process.
    '/opt/google/chrome/chrome',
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

function killProcessTree(pid: number | undefined): void {
  if (!pid) return;
  try {
    if (process.platform !== 'win32') {
      process.kill(-pid, 'SIGKILL');
    } else {
      process.kill(pid, 'SIGKILL');
    }
  } catch {
    // Process group already exited
  }
}

interface ChromeDumpResult {
  dom: string;
  stderr: string;
  code: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
}

async function runChromeDumpOnce(
  chrome: string,
  htmlPath: string,
  attemptDir: string,
  timeoutMs: number
): Promise<ChromeDumpResult> {
  mkdirSync(attemptDir, { recursive: true });
  const profileDir = join(attemptDir, 'profile');
  const outPath = join(attemptDir, 'stdout.txt');
  const errPath = join(attemptDir, 'stderr.txt');

  // Strip D-Bus/display vars that cause Chromium's dbus client to stall on Linux CI runners
  // and point XDG dirs inside attemptDir so Chrome never touches runner home directories.
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    XDG_CONFIG_HOME: join(attemptDir, 'xdg-config'),
    XDG_CACHE_HOME: join(attemptDir, 'xdg-cache'),
    XDG_DATA_HOME: join(attemptDir, 'xdg-data'),
  };
  delete env.DBUS_SESSION_BUS_ADDRESS;
  delete env.DBUS_SYSTEM_BUS_ADDRESS;
  delete env.DISPLAY;
  delete env.WAYLAND_DISPLAY;

  const args = [
    '--headless=new',
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--disable-gpu',
    '--disable-software-rasterizer',
    '--disable-crash-reporter',
    '--disable-breakpad',
    '--no-crash-upload',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-default-apps',
    '--disable-extensions',
    '--disable-sync',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-client-side-phishing-detection',
    '--disable-features=Translate,OptimizationHints,MediaRouter,DialMediaRouteProvider',
    '--metrics-recording-only',
    '--mute-audio',
    '--no-default-browser-check',
    '--no-first-run',
    '--password-store=basic',
    '--use-mock-keychain',
    `--user-data-dir=${profileDir}`,
    '--window-size=1440,1200',
    '--dump-dom',
    pathToFileURL(htmlPath).href,
  ];

  // Write stdout/stderr to files instead of pipes so a lingering descendant
  // (e.g. chrome_crashpad_handler or a distro wrapper `cat`) cannot hold pipes open.
  let outFd: number | null = null;
  let errFd: number | null = null;
  let child: ReturnType<typeof spawn>;
  try {
    outFd = openSync(outPath, 'w');
    errFd = openSync(errPath, 'w');
    child = spawn(chrome, args, {
      detached: process.platform !== 'win32',
      stdio: ['ignore', outFd, errFd],
      env,
    });
  } finally {
    if (outFd !== null) closeSync(outFd);
    if (errFd !== null) closeSync(errFd);
  }

  let timedOut = false;
  let code: number | null = null;
  let signal: NodeJS.Signals | null = null;

  try {
    await new Promise<void>((resolveDone, rejectDone) => {
      const timer = setTimeout(() => {
        timedOut = true;
        killProcessTree(child.pid);
        resolveDone();
      }, timeoutMs);
      timer.unref();

      child.once('error', (err) => {
        clearTimeout(timer);
        rejectDone(err);
      });
      child.once('exit', (exitCode, exitSignal) => {
        clearTimeout(timer);
        code = exitCode;
        signal = exitSignal;
        resolveDone();
      });
    });

    // If launched through a shell wrapper that streams stdout via a subshell `cat`,
    // give it a brief window to flush before reaping the process group.
    if (!timedOut && code === 0) {
      for (let i = 0; i < 10; i++) {
        const cur = existsSync(outPath) ? readFileSync(outPath, 'utf8') : '';
        if (cur.includes('</pre>')) break;
        await new Promise((r) => setTimeout(r, 25));
      }
    }
  } finally {
    killProcessTree(child.pid);
  }

  const dom = existsSync(outPath) ? readFileSync(outPath, 'utf8') : '';
  const stderr = existsSync(errPath) ? readFileSync(errPath, 'utf8') : '';
  return { dom, stderr, code, signal, timedOut };
}

async function dumpDomWithRetry(chrome: string, htmlPath: string, workDir: string): Promise<string> {
  const maxAttempts = 2;
  const timeoutMs = 25_000;
  let last: ChromeDumpResult | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const res = await runChromeDumpOnce(chrome, htmlPath, join(workDir, `attempt-${attempt}`), timeoutMs);
    if (!res.timedOut && res.code === 0 && res.dom.includes('<pre id="results">')) {
      return res.dom;
    }
    last = res;
    if (!res.timedOut) break;
  }

  const detail = last?.timedOut
    ? `timed out after ${timeoutMs} ms (${maxAttempts} attempts)`
    : `exit code=${String(last?.code)} signal=${String(last?.signal)}`;
  assert.fail(`Headless Chrome failed (${detail})\n${(last?.stderr ?? '').slice(-1000)}`);
}

function resolveBrowserBundle(): string | null {
  // Prefer the ephemeral bundle freshly built from src/ by scripts/test.mjs
  const liveBundle = resolve('.tmp-tests/pgprism.iife.js');
  if (existsSync(liveBundle)) return liveBundle;
  const distBundle = resolve('dist/pgprism.iife.js');
  if (existsSync(distBundle)) return distBundle;
  return null;
}

interface LayoutSample {
  planName: string;
  theme: string;
  width: number;
  rootWidth: number;
  bdInnerWidth: number;
  colCount: number;
  colWidths: number[];
  stacked: boolean;
  colOverlapX: number;
  colOverlapY: number;
  tableOverlapX: number;
  tableOverlapY: number;
  wrapEscapesBdInner: number[];
  wrapEscapesCol: number[];
  colScrollOverflows: number[];
  tableEscapesCol: number[];
  hScroll: number[];
  wrapOverflowX: string[];
  scrolledLeftAfterMax: number[];
  minFirstCellWidth: number;
  relLabels: string[];
  opLabels: string[];
}

test('Breakdown tables never overlap or escape their container across widths and themes', async (t) => {
  const chrome = findChromeBinary();
  if (!chrome) {
    if (process.env.CI) {
      assert.fail('Chrome/Chromium binary is required in CI for Breakdown layout verification');
    }
    t.skip('No Chrome/Chromium binary available for real-browser layout verification');
    return;
  }

  const bundlePath = resolveBrowserBundle();
  if (!bundlePath) {
    if (process.env.CI) {
      assert.fail('Browser bundle (.tmp-tests/pgprism.iife.js or dist/pgprism.iife.js) missing in CI');
    }
    t.skip('Browser bundle not built yet');
    return;
  }

  const bundleJs = readFileSync(bundlePath, 'utf8').replace(/<\/script>/gi, '<\\/script>');
  const workDir = mkdtempSync(join(tmpdir(), 'pgprism-bd-layout-'));

  try {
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
      { name: 'single', text: SINGLE_SECTION_PLAN },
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
          const bdEl = sr.querySelector('.pgp-breakdown');
          const bdR = bdEl.getBoundingClientRect();
          const bdStyle = getComputedStyle(bdEl);
          const bdInnerRight = bdR.right - parseFloat(bdStyle.paddingRight);
          const bdInnerWidth = Math.round((bdR.width - parseFloat(bdStyle.paddingLeft) - parseFloat(bdStyle.paddingRight)) * 10) / 10;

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

          const wrapOverflowX = wraps.map((w) => getComputedStyle(w).overflowX);
          const hScroll = wraps.map((w) => Math.max(0, w.scrollWidth - w.clientWidth));
          const scrolledLeftAfterMax = wraps.map((w) => {
            w.scrollLeft = w.scrollWidth;
            const pos = w.scrollLeft;
            w.scrollLeft = 0;
            return Math.round(pos * 10) / 10;
          });

          out.push({
            planName: plan.name,
            theme,
            width,
            rootWidth: Math.round(rootR.width * 10) / 10,
            bdInnerWidth,
            colCount: cols.length,
            colWidths: colRects.map((r) => Math.round(r.width * 10) / 10),
            stacked: colRects.length >= 2 && colRects[1].top >= colRects[0].bottom - 0.5,
            colOverlapX,
            colOverlapY,
            tableOverlapX,
            tableOverlapY,
            wrapEscapesBdInner: wrapRects.map((r) => Math.max(0, Math.round((r.right - bdInnerRight) * 10) / 10)),
            wrapEscapesCol: wrapRects.map((r, i) => Math.max(0, Math.round((r.right - colRects[i].right) * 10) / 10)),
            colScrollOverflows: cols.map((c) => Math.max(0, c.scrollWidth - c.clientWidth)),
            tableEscapesCol: tblRects.map((r, i) => Math.max(0, Math.round((r.right - colRects[i].right) * 10) / 10)),
            hScroll,
            wrapOverflowX,
            scrolledLeftAfterMax,
            minFirstCellWidth,
            relLabels: tables.length >= 2 ? Array.from(tables[0].querySelectorAll('tbody td:first-child')).map((td) => td.textContent) : [],
            opLabels: Array.from(tables[tables.length - 1].querySelectorAll('tbody td:first-child')).map((td) => td.textContent),
          });
        }
      }
    }
    document.getElementById('results').textContent = JSON.stringify(out);
  </script>
</body>
</html>`;

    writeFileSync(htmlPath, html, 'utf8');

    const dom = await dumpDomWithRetry(chrome, htmlPath, workDir);

    const match = /<pre id="results">([\s\S]*?)<\/pre>/.exec(dom);
    assert.ok(match, 'Expected headless browser harness to populate #results');
    const jsonText = match[1]!
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
    const samples = JSON.parse(jsonText) as LayoutSample[];
    assert.equal(samples.length, 42);

    for (const s of samples) {
      const ctx = `${s.planName} (${s.theme}) @ ${s.width}px`;
      const expectedCols = s.planName === 'single' ? 1 : 2;
      const zeroArr = Array(expectedCols).fill(0);

      assert.equal(s.colCount, expectedCols, `${ctx}: unexpected breakdown section count`);
      assert.ok(s.rootWidth <= s.width + 0.5, `${ctx}: .pgp-root expanded past container (${s.rootWidth}px > ${s.width}px)`);

      // Zero 2D overlap between breakdown columns or tables
      assert.ok(
        s.colOverlapX <= 0.5 || s.colOverlapY <= 0.5,
        `${ctx}: breakdown columns overlapped (${s.colOverlapX}x${s.colOverlapY}px)`
      );
      assert.ok(
        s.tableOverlapX <= 0.5 || s.tableOverlapY <= 0.5,
        `${ctx}: breakdown tables overlapped (${s.tableOverlapX}x${s.tableOverlapY}px)`
      );

      // Wrappers never escape .pgp-breakdown's inner padded box or their column
      assert.deepEqual(
        s.wrapEscapesBdInner.map((px) => (px <= 0.5 ? 0 : px)),
        zeroArr,
        `${ctx}: table wrapper escaped .pgp-breakdown padding box: ${JSON.stringify(s.wrapEscapesBdInner)}`
      );
      assert.deepEqual(
        s.wrapEscapesCol.map((px) => (px <= 0.5 ? 0 : px)),
        zeroArr,
        `${ctx}: table wrapper escaped .pgp-bd-col: ${JSON.stringify(s.wrapEscapesCol)}`
      );
      assert.deepEqual(
        s.colScrollOverflows.map((px) => (px <= 1 ? 0 : px)),
        zeroArr,
        `${ctx}: .pgp-bd-col itself overflowed: ${JSON.stringify(s.colScrollOverflows)}`
      );

      // Single-section breakdown fills the breakdown width cleanly
      if (s.planName === 'single') {
        assert.ok(
          Math.abs(s.colWidths[0]! - s.bdInnerWidth) <= 1.5,
          `${ctx}: single section did not fill container (${s.colWidths[0]}px vs ${s.bdInnerWidth}px)`
        );
      }

      // Side-by-side vs stacked behavior
      if (s.planName === 'partitioned') {
        if (s.width >= 1280) {
          assert.equal(s.stacked, false, `${ctx}: expected side-by-side layout at ${s.width}px`);
        } else if (s.width <= 640) {
          assert.equal(s.stacked, true, `${ctx}: expected stacked layout at ${s.width}px`);
        }
      } else if (s.planName === 'extreme') {
        if (s.width <= 1020) {
          assert.equal(s.stacked, true, `${ctx}: expected stacked layout for 83-char relation names at ${s.width}px`);
        }
      }

      // At >= 600px, tables fit inside their column with zero escape and zero horizontal scroll
      if (s.width >= 600) {
        assert.deepEqual(
          s.tableEscapesCol.map((px) => (px <= 0.5 ? 0 : px)),
          zeroArr,
          `${ctx}: table escaped its column: ${JSON.stringify(s.tableEscapesCol)}`
        );
        assert.deepEqual(
          s.hScroll.map((px) => (px <= 1 ? 0 : px)),
          zeroArr,
          `${ctx}: unexpected horizontal scroll at ${s.width}px: ${JSON.stringify(s.hScroll)}`
        );
      } else {
        // At narrow phone widths (< 600px), overflowing tables must scroll inside .pgp-bd-table-wrap (not clip)
        for (let i = 0; i < s.colCount; i++) {
          assert.equal(s.wrapOverflowX[i], 'auto', `${ctx}: wrapper[${i}] must allow horizontal scroll`);
          if (s.hScroll[i]! > 1) {
            assert.ok(
              s.scrolledLeftAfterMax[i]! > 0,
              `${ctx}: wrapper[${i}] reports hScroll=${s.hScroll[i]}px but failed to scroll horizontally`
            );
          }
        }
      }

      // First column never crushed into unreadable narrow strips
      assert.ok(s.minFirstCellWidth >= 115, `${ctx}: first column too narrow (${s.minFirstCellWidth}px)`);

      // Exact full text preserved (no silent truncation / stray chars)
      if (s.planName === 'partitioned') {
        assert.ok(s.relLabels.includes('entity_search.entity_names_g00000000_p0'), `${ctx}: missing relation label`);
        assert.ok(s.opLabels.includes('Index Only Scan'), `${ctx}: missing operator label`);
      } else if (s.planName === 'extreme') {
        assert.ok(
          s.relLabels.includes(
            'enterprise_analytics_prod.customer_verification_entity_names_generation_00000000_p0'
          ),
          `${ctx}: missing 83-char relation label`
        );
      } else {
        assert.ok(s.opLabels.includes('Result'), `${ctx}: missing Result operator label`);
      }
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('Collapsing or expanding a node keeps the clicked row in place (page scroll and max-height scroll)', async (t) => {
  const chrome = findChromeBinary();
  const bundlePath = resolveBrowserBundle();
  if (!chrome || !bundlePath) {
    if (process.env.CI) assert.fail('Chrome and the browser bundle are required in CI');
    t.skip('No Chrome/Chromium or browser bundle available');
    return;
  }
  // Append with 30 Subquery Scan -> Seq Scan pairs: 61 rows, enough to scroll
  const lines = ['Append  (cost=0.00..90.00 rows=30 width=4) (actual time=0.010..1.000 rows=30 loops=1)'];
  for (let i = 1; i <= 30; i++) {
    lines.push(`  ->  Subquery Scan on s${i}  (cost=0.00..3.00 rows=1 width=4) (actual time=0.010..0.030 rows=1 loops=1)`);
    lines.push(`        ->  Seq Scan on t${i}  (cost=0.00..3.00 rows=1 width=4) (actual time=0.010..0.020 rows=1 loops=1)`);
  }
  lines.push('Planning Time: 0.100 ms', 'Execution Time: 1.100 ms');
  const bundleJs = readFileSync(bundlePath, 'utf8').replace(/<\/script>/gi, '<\\/script>');
  const workDir = mkdtempSync(join(tmpdir(), 'pgprism-collapse-'));
  try {
    const htmlPath = join(workDir, 'harness.html');
    writeFileSync(
      htmlPath,
      `<!doctype html>
<html><head><meta charset="utf-8"><style>body { margin: 0; } #top { height: 1500px; } #bottom { height: 400px; }</style></head>
<body>
  <div id="top"></div>
  <div id="wrap" style="width: 1100px"></div>
  <div id="bottom"></div>
  <pre id="results"></pre>
  <script>${bundleJs}</script>
  <script>
    const planText = ${JSON.stringify(lines.join('\n'))};
    const wrap = document.getElementById('wrap');
    const out = {};
    function mount(maxHeight) {
      wrap.innerHTML = '';
      window.scrollTo(0, 0);
      const el = document.createElement('pg-plan');
      el.setAttribute('theme', 'light');
      if (maxHeight) el.setAttribute('max-height', maxHeight);
      wrap.appendChild(el);
      el.plan = planText;
      return el.shadowRoot;
    }
    function row(sr, name) {
      return Array.from(sr.querySelectorAll('[data-node-id]')).find((r) => r.textContent.includes(name));
    }
    function clickFold(sr, name) {
      const before = row(sr, name).getBoundingClientRect().top;
      row(sr, name).querySelector('button[aria-label$="subtree"]').click();
      return Math.round((row(sr, name).getBoundingClientRect().top - before) * 10) / 10;
    }
    try {
      // Page scroll (guard): target row near the bottom of the window
      let sr = mount(null);
      window.scrollBy(0, row(sr, 's25').getBoundingClientRect().top - 900);
      out.pageCollapse = clickFold(sr, 's25');
      out.pageExpand = clickFold(sr, 's25');
      // max-height: the table scrolls inside its own box (as in Postgres.ai Console)
      sr = mount('400px');
      const main = sr.querySelector('.pgp-main');
      window.scrollBy(0, main.getBoundingClientRect().top - 100);
      main.scrollTop += row(sr, 's20').getBoundingClientRect().top - main.getBoundingClientRect().top - 200;
      out.boxScrollTop = main.scrollTop;
      out.boxCollapse = clickFold(sr, 's20');
      out.boxExpand = clickFold(sr, 's20');
    } catch (e) {
      out.error = String(e && e.stack || e);
    }
    document.getElementById('results').textContent = JSON.stringify(out);
  </script>
</body></html>`
    );
    const dom = await dumpDomWithRetry(chrome, htmlPath, workDir);
    const m = /<pre id="results">([\s\S]*?)<\/pre>/.exec(dom);
    assert.ok(m, 'results block missing');
    const res = JSON.parse(
      m[1]!.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    ) as Record<string, number | string>;
    assert.equal(res.error, undefined, String(res.error));
    assert.ok((res.boxScrollTop as number) > 100, `box did not scroll: ${JSON.stringify(res)}`);
    for (const k of ['pageCollapse', 'pageExpand', 'boxCollapse', 'boxExpand']) {
      assert.ok(Math.abs(res[k] as number) < 1, `${k}: row moved ${res[k]} px (${JSON.stringify(res)})`);
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('Embedded in a host that scrolls an inner element: clicks in the viewer do not move the page', async (t) => {
  const chrome = findChromeBinary();
  const bundlePath = resolveBrowserBundle();
  if (!chrome || !bundlePath) {
    if (process.env.CI) assert.fail('Chrome and the browser bundle are required in CI');
    t.skip('No Chrome/Chromium or browser bundle available');
    return;
  }
  // Same 61-row plan as above
  const lines = ['Append  (cost=0.00..90.00 rows=30 width=4) (actual time=0.010..1.000 rows=30 loops=1)'];
  for (let i = 1; i <= 30; i++) {
    lines.push(`  ->  Subquery Scan on s${i}  (cost=0.00..3.00 rows=1 width=4) (actual time=0.010..0.030 rows=1 loops=1)`);
    lines.push(`        ->  Seq Scan on t${i}  (cost=0.00..3.00 rows=1 width=4) (actual time=0.010..0.020 rows=1 loops=1)`);
  }
  lines.push('Planning Time: 0.100 ms', 'Execution Time: 1.100 ms');
  const bundleJs = readFileSync(bundlePath, 'utf8').replace(/<\/script>/gi, '<\\/script>');
  const workDir = mkdtempSync(join(tmpdir(), 'pgprism-embed-'));
  try {
    const htmlPath = join(workDir, 'harness.html');
    // Like the Postgres.ai Console: the page scrolls inside #sc, not the window; the viewer has max-height.
    writeFileSync(
      htmlPath,
      `<!doctype html>
<html><head><meta charset="utf-8"><style>
  html, body { margin: 0; height: 100%; overflow: hidden; }
  #sc { height: 700px; overflow: auto; }
  #top { height: 600px; } #bottom { height: 600px; }
</style></head>
<body>
  <div id="sc"><div id="top"></div><div id="wrap" style="width: 1100px"></div><div id="bottom"></div></div>
  <pre id="results"></pre>
  <script>${bundleJs}</script>
  <script>
    const planText = ${JSON.stringify(lines.join('\n'))};
    const bigShrinkLines = ['Append  (cost=0.00..90.00 rows=10 width=4) (actual time=0.010..1.000 rows=10 loops=1)'];
    for (let g = 1; g <= 10; g++) {
      bigShrinkLines.push(\`  ->  Subquery Scan on g\${g}  (cost=0.00..9.00 rows=5 width=4) (actual time=0.010..0.090 rows=5 loops=1)\`);
      for (let c = 1; c <= 5; c++) {
        bigShrinkLines.push(\`        ->  Seq Scan on c\${g}_\${c}  (cost=0.00..1.50 rows=1 width=4) (actual time=0.010..0.015 rows=1 loops=1)\`);
      }
    }
    bigShrinkLines.push('Planning Time: 0.100 ms', 'Execution Time: 1.100 ms');
    const bigShrinkPlan = bigShrinkLines.join('\\n');
    const sc = document.getElementById('sc');
    const wrap = document.getElementById('wrap');
    const out = {};
    // maxHeight 1200px: the collapsed table is shorter than the box, so the box shrinks
    function mount(maxHeight, text = planText) {
      wrap.innerHTML = '';
      sc.scrollTop = 0;
      const el = document.createElement('pg-plan');
      el.setAttribute('theme', 'light');
      el.setAttribute('max-height', maxHeight);
      wrap.appendChild(el);
      el.plan = text;
      return el.shadowRoot;
    }
    const button = (sr, text) => Array.from(sr.querySelectorAll('button')).find((b) => b.textContent.trim() === text);
    // by label: a bare 's30' also matches the Append row's '1.00 ms30 / 30'
    const row = (sr, name) => Array.from(sr.querySelectorAll('[data-node-id]')).find((r) => new RegExp('on ' + name + '(?![0-9])').test(r.textContent));
    const toBottom = () => { sc.scrollTop = sc.scrollHeight; };
    const moved = (before) => Math.round((wrap.getBoundingClientRect().top - before) * 10) / 10;
    try {
      // 1. From scrollTop = 0: Collapse all & Flame -> Table leave 0 permanent minHeight void
      let sr = mount('1200px', bigShrinkPlan);
      out.bigBoxHeight = sr.querySelector('.pgp-main').getBoundingClientRect().height;
      button(sr, 'Collapse all').click();
      out.topCollapseMinHeight = sr.querySelector('.pgp-main').style.minHeight;
      out.topCollapseHeight = sr.querySelector('.pgp-main').getBoundingClientRect().height;

      sr = mount('1200px', bigShrinkPlan);
      button(sr, 'Collapse all').click();
      button(sr, 'Flame').click();
      button(sr, 'Table').click();
      out.topSwitchMinHeight = sr.querySelector('.pgp-main').style.minHeight;
      out.topSwitchHeight = sr.querySelector('.pgp-main').getBoundingClientRect().height;

      // 2. From bottom: Collapse all has < 1px jump, shrinks floor on scroll-up, clears minHeight
      sr = mount('1200px', bigShrinkPlan);
      toBottom();
      let before = wrap.getBoundingClientRect().top;
      button(sr, 'Collapse all').click();
      out.bigCollapseAll = moved(before);
      out.bottomCollapseMinHeightBefore = sr.querySelector('.pgp-main').style.minHeight;
      const st0 = sc.scrollTop;
      sc.scrollTop = Math.max(0, st0 - 200);
      sc.dispatchEvent(new Event('scroll'));
      out.scrollStepTopDelta = Math.round((st0 - sc.scrollTop) * 10) / 10;
      out.bottomCollapseMinHeightMid = parseFloat(sr.querySelector('.pgp-main').style.minHeight || '0');
      sc.scrollTop = 0;
      sc.dispatchEvent(new Event('scroll'));
      out.bottomCollapseMinHeightAfter = sr.querySelector('.pgp-main').style.minHeight;
      out.bottomCollapseHeightAfter = sr.querySelector('.pgp-main').getBoundingClientRect().height;

      // 3. Original PR #12 scenarios (30-pair plan): Collapse all at bottom, foldRow mid-page, Flame -> Table at bottom
      sr = mount('1200px');
      out.boxHeight = sr.querySelector('.pgp-main').getBoundingClientRect().height;
      toBottom();
      before = wrap.getBoundingClientRect().top;
      button(sr, 'Collapse all').click();
      out.collapseAll = moved(before);
      sc.scrollTop = 0;
      sc.dispatchEvent(new Event('scroll'));
      out.pr12CollapseMinHeightAfter = sr.querySelector('.pgp-main').style.minHeight;

      // Fold the last row with the table box scrolled to its end: the box cannot make up the
      // shift, so the host scroller has to (mid-page, so it has room)
      sr = mount('400px');
      sc.scrollTop = 400;
      const main = sr.querySelector('.pgp-main');
      main.scrollTop = main.scrollHeight;
      const r0 = row(sr, 's30').getBoundingClientRect().top;
      out.foldLabel = row(sr, 's30').textContent.slice(0, 40);
      row(sr, 's30').querySelector('button[aria-label$="subtree"]').click();
      out.foldRow = Math.round((row(sr, 's30').getBoundingClientRect().top - r0) * 10) / 10;

      // Flame (61 rows, fills the box) -> the collapsed table at the bottom of the host page
      sr = mount('1200px', bigShrinkPlan);
      button(sr, 'Collapse all').click();
      button(sr, 'Flame').click();
      toBottom();
      before = wrap.getBoundingClientRect().top;
      button(sr, 'Table').click();
      out.switchView = moved(before);
      out.bottomSwitchMinHeightBefore = sr.querySelector('.pgp-main').style.minHeight;
      sc.scrollTop = 0;
      sc.dispatchEvent(new Event('scroll'));
      out.bottomSwitchMinHeightAfter = sr.querySelector('.pgp-main').style.minHeight;
      out.bottomSwitchHeightAfter = sr.querySelector('.pgp-main').getBoundingClientRect().height;
    } catch (e) {
      out.error = String(e && e.stack || e);
    }
    document.getElementById('results').textContent = JSON.stringify(out);
  </script>
</body></html>`
    );
    const dom = await dumpDomWithRetry(chrome, htmlPath, workDir);
    const m = /<pre id="results">([\s\S]*?)<\/pre>/.exec(dom);
    assert.ok(m, 'results block missing');
    const res = JSON.parse(
      m[1]!.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    ) as Record<string, number | string>;
    assert.equal(res.error, undefined, String(res.error));
    assert.ok((res.boxHeight as number) > 1100, `table box not at max-height: ${JSON.stringify(res)}`);
    assert.ok((res.bigBoxHeight as number) > 1100, `bigShrink table box not at max-height: ${JSON.stringify(res)}`);
    for (const k of ['collapseAll', 'bigCollapseAll', 'foldRow', 'switchView']) {
      assert.ok(Math.abs(res[k] as number) < 1, `${k}: moved ${res[k]} px (${JSON.stringify(res)})`);
    }
    assert.equal(res.topCollapseMinHeight, '', 'top Collapse all should not leave minHeight');
    assert.ok((res.topCollapseHeight as number) < (res.bigBoxHeight as number) - 400, `top Collapse all left void: ${JSON.stringify(res)}`);
    assert.equal(res.topSwitchMinHeight, '', 'top Flame -> Table should not leave minHeight');
    assert.ok((res.topSwitchHeight as number) < (res.bigBoxHeight as number) - 400, `top Flame -> Table left void: ${JSON.stringify(res)}`);
    assert.notEqual(res.bottomCollapseMinHeightBefore, '', 'bottom Collapse all should apply scroll-demand floor');
    assert.ok(Math.abs((res.scrollStepTopDelta as number) - 200) < 2, `scroll-up step clamped unexpectedly: ${JSON.stringify(res)}`);
    assert.ok((res.bottomCollapseMinHeightMid as number) > 950 && (res.bottomCollapseMinHeightMid as number) < 1050, `minHeight did not shrink smoothly on scroll-up: ${JSON.stringify(res)}`);
    assert.equal(res.bottomCollapseMinHeightAfter, '', 'scroll-up to top should clear minHeight after Collapse all');
    assert.ok((res.bottomCollapseHeightAfter as number) < (res.bigBoxHeight as number) - 400, `bottom Collapse all retained void after scroll-up: ${JSON.stringify(res)}`);
    assert.equal(res.pr12CollapseMinHeightAfter, '', 'PR #12 Collapse all should clear minHeight after scroll-up');
    assert.notEqual(res.bottomSwitchMinHeightBefore, '', 'bottom Flame -> Table should apply scroll-demand floor');
    assert.equal(res.bottomSwitchMinHeightAfter, '', 'scroll-up to top should clear minHeight after Flame -> Table');
    assert.ok((res.bottomSwitchHeightAfter as number) < (res.bigBoxHeight as number) - 400, `bottom Flame -> Table retained void after scroll-up: ${JSON.stringify(res)}`);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('Embedded 1000px container fits parallel join table without horizontal overflow', async (t) => {
  const chrome = findChromeBinary();
  const bundlePath = resolveBrowserBundle();
  if (!chrome || !bundlePath) {
    if (process.env.CI) assert.fail('Chrome and the browser bundle are required in CI');
    t.skip('No Chrome/Chromium or browser bundle available');
    return;
  }
  const bundleJs = readFileSync(bundlePath, 'utf8').replace(/<\/script>/gi, '<\\/script>');
  const workDir = mkdtempSync(join(tmpdir(), 'pgprism-narrow-embed-'));
  try {
    const htmlPath = join(workDir, 'harness.html');
    writeFileSync(
      htmlPath,
      `<!doctype html>
<html><head><meta charset="utf-8"><style>
  body { margin: 0; padding: 16px; }
  #wrap { margin: 0 auto; }
</style></head>
<body>
  <div id="wrap"></div>
  <pre id="results"></pre>
  <script>${bundleJs}</script>
  <script>
    const planText = ${JSON.stringify(MOVIES_SEQ_SCANS_PLAN)};
    const wrap = document.getElementById('wrap');
    const out = [];
    try {
      for (const width of [1000, 1180, 1280]) {
        wrap.innerHTML = '';
        wrap.style.width = width + 'px';
        const el = document.createElement('pg-plan');
        el.setAttribute('theme', 'dark');
        el.setAttribute('max-height', '600px');
        wrap.appendChild(el);
        el.plan = planText;
        const sr = el.shadowRoot;
        const main = sr.querySelector('.pgp-main');
        const root = sr.querySelector('.pgp-root');
        const subEl = sr.querySelector('.pgp-node-sub');
        const baseSample = {
          width,
          withInsp: false,
          rootWidth: Math.round(root.getBoundingClientRect().width * 10) / 10,
          scrollWidth: main.scrollWidth,
          clientWidth: main.clientWidth,
          nodeSubDisplay: subEl ? getComputedStyle(subEl).display : 'missing',
        };
        out.push(baseSample);

        // Select deepest node (depth 6) to open the inspector as well
        const deepRow = Array.from(sr.querySelectorAll('[data-node-id]')).find((r) => r.textContent.includes('actor a'));
        deepRow.click();
        const mainInsp = sr.querySelector('.pgp-main');
        const th5 = sr.querySelector('.pgp-table th:nth-child(5)');
        const th7 = sr.querySelector('.pgp-table th:nth-child(7)');
        out.push({
          width,
          withInsp: true,
          hasInspClass: Boolean(sr.querySelector('.pgp-workspace.with-insp')),
          rootWidth: Math.round(sr.querySelector('.pgp-root').getBoundingClientRect().width * 10) / 10,
          scrollWidth: mainInsp.scrollWidth,
          clientWidth: mainInsp.clientWidth,
          col5Display: th5 ? getComputedStyle(th5).display : 'missing',
          col7Display: th7 ? getComputedStyle(th7).display : 'missing',
        });
      }
    } catch (e) {
      out.push({ error: String(e && e.stack || e) });
    }
    document.getElementById('results').textContent = JSON.stringify(out);
  </script>
</body></html>`
    );
    const dom = await dumpDomWithRetry(chrome, htmlPath, workDir);
    const m = /<pre id="results">([\s\S]*?)<\/pre>/.exec(dom);
    assert.ok(m, 'results block missing');
    const samples = JSON.parse(
      m[1]!.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    ) as Array<Record<string, unknown>>;
    for (const s of samples) {
      assert.equal(s.error, undefined, String(s.error));
      const ctx = `width=${s.width} withInsp=${s.withInsp}`;
      assert.ok((s.rootWidth as number) <= (s.width as number) + 0.5, `${ctx}: rootWidth ${s.rootWidth} > ${s.width}`);
      assert.ok(
        (s.scrollWidth as number) <= (s.clientWidth as number) + 2,
        `${ctx}: horizontal overflow scrollWidth=${s.scrollWidth} > clientWidth=${s.clientWidth}`
      );
      if (!s.withInsp) {
        if ((s.width as number) <= 1100) {
          assert.equal(s.nodeSubDisplay, 'none', `${ctx}: expected .pgp-node-sub hidden below 1100px`);
        } else {
          assert.notEqual(s.nodeSubDisplay, 'none', `${ctx}: expected .pgp-node-sub visible above 1100px`);
        }
      } else {
        assert.equal(s.hasInspClass, true, `${ctx}: inspector not opened`);
        if ((s.width as number) <= 1420) {
          assert.equal(s.col5Display, 'none', `${ctx}: col 5 should hide at <= 1420px`);
          assert.equal(s.col7Display, 'none', `${ctx}: col 7 should hide at <= 1420px`);
        }
      }
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('comparison demo links both plan trees, switches back to single mode and handles narrow embeds', async t => {
  const chrome = findChromeBinary();
  const bundle = resolveBrowserBundle();
  if (!chrome || !bundle) {
    if (process.env.CI) assert.fail('Chrome and the browser build are required');
    t.skip('Chrome or browser build unavailable');
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), 'pgprism-compare-'));
  try {
    const page = join(dir, 'compare.html');
    const js = readFileSync(bundle, 'utf8').replace(/<\/script>/gi, '<\\/script>');
    const demo = readFileSync('demo/index.html', 'utf8').replace(
      /<!-- pgprism:inline-bundle:start -->[\s\S]*?<!-- pgprism:inline-bundle:end -->/,
      () => `<script>${js}</script>`);
    const check = `<pre id="results"></pre><script>
      const byId = id => document.getElementById(id);
      const result = [];
      try {
        byId('pasteDetails').open = true;
        byId('compareSampleBtn').click();
        const host = byId('comparison');
        const sr = host.shadowRoot;
        const q = s => sr.querySelector(s);
        result.push(q('.pgp-compare').textContent.includes('737 MiB'), byId('viewer').hidden);
        q('.pgp-compare summary').click();
        const list = q('.pgp-change-list');
        result.push(q('.pgp-persistent').textContent.includes('89'), q('.pgp-compare').textContent.includes('Shared hit rate'));
        list.scrollTop = list.scrollHeight;
        const atBottom = list.scrollTop;
        list.querySelector('button:last-of-type').click();
        result.push(atBottom > 0 && list.scrollTop === atBottom);
        for (const side of ['before', 'after']) {
          const link = q('.pgp-change button[aria-label^="Open ' + side + '"]');
          const title = link.textContent;
          link.click();
          result.push(q('.pgp-insp-title').textContent === title, q('.pgp-compare details').open);
        }
        for (const width of [320, 680, 1100]) {
          host.style.width = width + 'px';
          const panel = q('.pgp-compare');
          result.push(panel.scrollWidth <= panel.clientWidth + 1);
        }
        for (const id of ['planInput', 'afterInput']) {
          byId(id).value = Array(3).fill(byId(id).value).join('\\n---\\n');
        }
        byId('compareBtn').click();
        result.push(q('.pgp-compare').textContent.includes('3 runs'));
        const firstRun = byId('planInput').value.split('\\n---\\n')[0].trim();
        const previous = q('.pgp-compare');
        byId('afterInput').value = 'Result\\n---\\nResult\\nSeq Scan on t';
        byId('compareBtn').click();
        result.push(/After run 2: .*---/.test(byId('pasteErr').textContent), previous === q('.pgp-compare'));
        byId('afterInput').value = 'invalid';
        byId('compareBtn').click();
        result.push(!!byId('pasteErr').textContent, !!q('.pgp-compare'));
        byId('applyPlanBtn').click();
        result.push(!byId('viewer').hidden && host.hidden);
        result.push(byId('viewer').getAttribute('plan') === firstRun);
        const a = firstRun;
        const handle = pgprism.renderPlan(host, a, { compareWith: a, showCopyForLlm:false, theme:'light' });
        result.push(!q('.pgp-compare .pgp-btn-action'), handle.getState().comparisonSide === 'after');
        handle.setMetric('rows');
        q('.pgp-compare [aria-pressed]').click();
        result.push(handle.getState().metric === 'rows');
        result.push(handle.getState().comparisonSide === 'before');
        const filtered = 'Seq Scan on t  (actual rows=2 loops=1)\\n  Filter: (name = \\'<b>staff</b>\\')';
        handle.update(filtered.replace('staff', 'guest'), { compareWith: filtered });
        q('.pgp-compare summary').click();
        const condition = q('.pgp-condition');
        result.push(condition.textContent.includes('<b>staff</b>'), condition.textContent.includes('<b>guest</b>'),
          !condition.querySelector('b'));
        const perf = q('.pgp-performance');
        perf.open = true;
        perf.dispatchEvent(new Event('toggle'));
        result.push(perf.textContent.includes('Total rows'), perf.textContent.includes('2 → 2'));
        for (const side of ['before', 'after']) {
          perf.querySelector('button[aria-label^="Open ' + side + '"]').click();
          result.push(handle.getState().comparisonSide === side, perf.open);
        }
        host.hidden = false;
        const local = 'Seq Scan on t  (actual time=0.012..0.036 rows=4 loops=1)\\n  Buffers: local hit=7';
        handle.update(local, { compareWith: local });
        const localPerf = q('.pgp-performance');
        localPerf.open = true;
        localPerf.dispatchEvent(new Event('toggle'));
        const metrics = [...localPerf.querySelectorAll('.pgp-node-metric')];
        result.push(metrics.length === 4, metrics.every(m => m.offsetTop === metrics[0].offsetTop));
        const union = (x, y) => 'Append\\n  ->  Seq Scan on t a\\n        Filter: (id = ' + x +
          ')\\n  ->  Seq Scan on t a_1\\n        Filter: (id = ' + y + ')';
        handle.update(union(23, 7), { compareWith: union(7, 23) });
        result.push(!q('.pgp-compare').textContent.includes('No structural changes'),
          q('.pgp-unpaired').querySelectorAll('button').length === 4);
        q('.pgp-unpaired').closest('details').open = true;
        for (const side of ['before', 'after']) {
          const button = q('.pgp-unpaired [aria-label^="Open ' + side + ' row 2,"]');
          result.push(button.textContent.includes(side === 'before' ? 'id = 7' : 'id = 23'));
          button.click();
          result.push(handle.getState().comparisonSide === side, handle.getState().selectedNodeId === 'n1');
        }
        handle.update(a, { compareWith: undefined });
        result.push(!q('.pgp-compare'), handle.getState().comparisonSide === undefined);
        handle.destroy();
        result.push(!q('.pgp-root'));
      } catch (e) { result.push(String(e), byId('pasteErr').textContent); }
      byId('results').textContent = JSON.stringify(result);
    </script>`;
    writeFileSync(page, demo.replace('</body>', () => check + '</body>'));
    const dom = await dumpDomWithRetry(chrome, page, dir);
    const data = /<pre id="results">([\s\S]*?)<\/pre>/.exec(dom)?.[1];
    assert.deepEqual(JSON.parse(data || '[]'), Array(45).fill(true));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('copy handles denied, missing and delayed writes in both embedding modes', async t => {
  const chrome = findChromeBinary();
  const bundle = resolveBrowserBundle();
  if (!chrome || !bundle) {
    if (process.env.CI) assert.fail('Chrome and the browser build are required');
    t.skip('Chrome or browser build unavailable');
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), 'pgprism-copy-'));
  try {
    const page = join(dir, 'copy.html');
    const js = readFileSync(bundle, 'utf8').replace(/<\/script>/gi, '<\\/script>');
    writeFileSync(page, `<!doctype html><meta charset="utf-8">
      <pre id="results"></pre><script>${js}</script>
      <script type="module">
      const result = {};
      try {
        for (const useShadow of [true, false]) {
          const host = document.createElement('div');
          document.body.append(host);
          const plan = 'Seq Scan on orders  (actual rows=4 loops=1)';
          const handle = pgprism.renderPlan(host, plan, { useShadow, compareWith: plan });
          const root = host.shadowRoot || host;
          const q = sel => root.querySelector(sel);
          const btn = q('.pgp-compare .pgp-btn-action');
          const expected = pgprism.formatComparisonForLLM(pgprism.comparePlans(plan, plan));
          const check = (name, ok) => { result[name + (useShadow ? ' shadow' : ' light')] = !!ok; };
          const focused = () => (useShadow ? root : document).activeElement;
          const clipboard = value => Object.defineProperty(navigator, 'clipboard', { configurable:true, value });
          let text;
          clipboard({writeText: async val => { text = val; }});
          btn.click();
          await Promise.resolve();
          check('success', text === expected && btn.textContent === 'Copied' && !q('dialog'));
          for (const mode of ['rejected', 'missing', 'throws']) {
            clipboard(mode === 'missing' ? undefined : {writeText() {
              if (mode === 'throws') throw new Error('denied');
              return Promise.reject(new Error('blocked'));
            }});
            btn.click();
            await Promise.resolve();
            const dialog = q('dialog');
            const field = dialog.querySelector('textarea');
            check(mode + ' content', dialog.open && field.readOnly && field.value === expected &&
              btn.textContent !== 'Copied' && field.selectionStart === 0 && field.selectionEnd === expected.length);
            field.setSelectionRange(0, 0);
            dialog.querySelector('button').click();
            check(mode + ' select', field.selectionEnd === expected.length && focused() === field);
            dialog.querySelector('button:last-child').click();
            // Another action can take focus before the queued close event.
            const target = mode === 'throws' ? q('.pgp-toolbar .pgp-btn-action') : btn;
            if (target !== btn) target.focus();
            dialog.dispatchEvent(new Event('close'));
            check(mode + ' close', !q('dialog') && focused() === target);
          }
          let reject;
          clipboard({writeText: () => new Promise((_, fail) => { reject = fail; })});
          btn.click();
          clipboard({writeText: async () => {}});
          const summary = q('.pgp-toolbar .pgp-btn-action');
          summary.click();
          reject(new Error('superseded'));
          await Promise.resolve();
          check('newer action', summary.textContent === 'Copied' && !q('dialog'));
          clipboard({writeText: () => new Promise((_, fail) => { reject = fail; })});
          btn.click();
          handle.update('Result', { compareWith: 'Result', showCopyForLlm:false });
          reject(new Error('old comparison'));
          await Promise.resolve();
          check('stale', !q('dialog') && !q('.pgp-compare .pgp-btn-action'));
          handle.destroy();
          host.remove();
        }
      } catch(e) { result.error = String(e); }
      document.getElementById('results').textContent = JSON.stringify(result);
      </script>`);
    const dom = await dumpDomWithRetry(chrome, page, dir);
    const data = JSON.parse(/<pre id="results">([\s\S]*?)<\/pre>/.exec(dom)?.[1] || '{}');
    assert.equal(Object.keys(data).length, 24, JSON.stringify(data));
    for (const [name, ok] of Object.entries(data)) assert.equal(ok, true, name);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
