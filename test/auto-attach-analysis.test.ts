import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzePlan,
  diagnosePlan,
  formatForLLM,
  isLikelyExplainPlan,
  jsonToText,
  parsePlan,
  PGPRISM_CSS,
  PgPlanElement,
  renderPlan,
  type PlanState,
} from '../src/index';
import { bootstrapDocument, resolveAutoAttachScriptConfig } from '../src/auto-attach';
import {
  parseCssColor,
  relativeLuminance,
  resolveInitialTheme,
  resolveThemeFromBackgroundLayers,
} from '../src/ui/render';
import { CORRELATED_SUBPLANS_PLAN, CTE_BITMAP_PLAN } from './sample-plans-fixture';

test('isLikelyExplainPlan accepts JSON/TEXT plans and rejects arbitrary SQL, JSON, and prose', () => {
  assert.equal(isLikelyExplainPlan('SELECT id, name FROM users WHERE active = true;'), false);
  assert.equal(isLikelyExplainPlan('EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM users;'), false);
  assert.equal(isLikelyExplainPlan('{"name": "pgprism", "version": "0.1.0"}'), false);
  assert.equal(isLikelyExplainPlan('{"Plan": "enterprise", "Node Type": 42}'), false);
  assert.equal(isLikelyExplainPlan('Total time: 12.3 ms\nRows: 100\nPlanning: done'), false);
  assert.equal(isLikelyExplainPlan('Seq Scan on users'), false);

  assert.equal(
    isLikelyExplainPlan('Seq Scan on users  (cost=0.00..15.50 rows=550 width=32) (actual time=0.012..0.089 rows=550 loops=1)'),
    true
  );
  assert.equal(
    isLikelyExplainPlan('QUERY PLAN\n----------\nResult  (cost=0.00..0.01 rows=1 width=4)\n(1 row)'),
    true
  );
  assert.equal(
    isLikelyExplainPlan('Seq Scan on users\n  Filter: (id > 10)\n  Buffers: shared hit=4'),
    true
  );
  assert.equal(
    isLikelyExplainPlan('[{"Plan": {"Node Type": "Result", "Startup Cost": 0, "Total Cost": 0.01, "Plan Rows": 1, "Plan Width": 4}}]'),
    true
  );
});

test('analyzePlan aggregates byRelation, byNodeType, CPU* vs I/O split, buffer hit %, and SubPlan targets', () => {
  const samplePlan = CTE_BITMAP_PLAN;
  const analysis = analyzePlan(samplePlan);

  assert.ok(analysis.diagnostics.length > 0);
  assert.ok(analysis.bufferHitPercent !== null && analysis.bufferHitPercent > 90);
  assert.ok(analysis.byRelation.some((r) => r.name === 't1'));
  assert.ok(analysis.byNodeType.some((t) => t.nodeType === 'Bitmap Heap Scan'));
  assert.ok(analysis.parsed.subplanTargets['SubPlan 2']);
  assert.ok(analysis.parsed.subplanTargets['CTE recent']);
  assert.ok(analyzePlan(CORRELATED_SUBPLANS_PLAN).parsed.subplanTargets['SubPlan expr_2']);

  // I/O timing CPU* split check
  const ioPlan = [
    {
      Plan: {
        'Node Type': 'Seq Scan',
        'Parallel Aware': false,
        'Relation Name': 'items',
        Alias: 'items',
        'Startup Cost': 0,
        'Total Cost': 100,
        'Plan Rows': 1000,
        'Plan Width': 8,
        'Actual Startup Time': 0.1,
        'Actual Total Time': 80,
        'Actual Rows': 1000,
        'Actual Loops': 1,
        'Shared Hit Blocks': 800,
        'Shared Read Blocks': 200,
        'Shared I/O Read Time': 50,
      },
      'Execution Time': 82,
    },
  ];
  const ioAnalysis = analyzePlan(ioPlan);
  assert.equal(ioAnalysis.exclusiveIoMs, 50);
  assert.equal(ioAnalysis.exclusiveCpuMs, 32);
  assert.equal(Math.round(ioAnalysis.bufferHitPercent!), 80);
  assert.equal(typeof jsonToText(ioPlan), 'string');

  const md = formatForLLM(samplePlan);
  assert.match(md, /# PostgreSQL execution plan summary/);
  assert.match(md, /## Findings/);
  assert.match(md, /## Top relations \/ indexes/);
  assert.match(md, /```text/);

  const nodeMd = formatForLLM(analysis.parsed, { nodeId: analysis.parsed.plan.id });
  assert.match(nodeMd, /### Node:/);
  assert.match(nodeMd, /- Path:/);
});

interface FakeEl {
  tagName: string;
  children: FakeEl[];
  parentNode: FakeEl | null;
  parentElement: FakeEl | null;
  attributes: Map<string, string>;
  style: Record<string, string>;
  className: string;
  hidden: boolean;
  textContent: string;
  plan?: unknown;
  readonly firstChild: FakeEl | null;
  readonly childNodes: FakeEl[];
  getAttribute(k: string): string | null;
  setAttribute(k: string, v: string): void;
  hasAttribute(k: string): boolean;
  removeAttribute(k: string): void;
  closest(sel: string): FakeEl | null;
  querySelector(sel: string): FakeEl | null;
  insertBefore(node: FakeEl, ref: FakeEl | null): FakeEl;
  appendChild(node: FakeEl): FakeEl;
  removeChild(node: FakeEl): FakeEl;
  append(...nodes: FakeEl[]): void;
  remove(): void;
  scrollIntoView(): void;
  addEventListener(type: string, fn: (e: unknown) => void): void;
  dispatchEvent(ev: { type: string }): boolean;
  classList: { contains(c: string): boolean };
}

function makeFakeEl(tagName: string, attrs: Record<string, string> = {}, textContent = '', bgColor = 'rgba(0, 0, 0, 0)'): FakeEl {
  const attributes = new Map(Object.entries(attrs));
  const listeners = new Map<string, Array<(e: unknown) => void>>();
  const styleObj: Record<string, string> = bgColor ? { backgroundColor: bgColor } : {};
  Object.defineProperty(styleObj, 'setProperty', {
    value: (k: string, v: string) => {
      styleObj[k] = v;
    },
  });
  const el: FakeEl = {
    tagName: tagName.toUpperCase(),
    children: [],
    parentNode: null,
    parentElement: null,
    attributes,
    style: styleObj,
    className: attrs['class'] ?? '',
    hidden: false,
    textContent,
    get firstChild() {
      return this.children[0] ?? null;
    },
    get childNodes() {
      return this.children;
    },
    getAttribute(k: string) {
      return this.attributes.get(k) ?? null;
    },
    setAttribute(k: string, v: string) {
      this.attributes.set(k, v);
      if (k === 'class') this.className = v;
    },
    hasAttribute(k: string) {
      return this.attributes.has(k);
    },
    removeAttribute(k: string) {
      this.attributes.delete(k);
    },
    closest(sel: string): FakeEl | null {
      let cur: FakeEl | null = this;
      while (cur) {
        if (sel === 'pg-plan' && cur.tagName === 'PG-PLAN') return cur;
        if (sel === '[data-theme]' && cur.hasAttribute('data-theme')) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelector(sel: string): FakeEl | null {
      const nodeIdMatch = /^\[data-node-id="([^"]+)"\]$/.exec(sel);
      for (const ch of this.children) {
        if (sel === 'code' && ch.tagName === 'CODE') return ch;
        if (nodeIdMatch && ch.getAttribute('data-node-id') === nodeIdMatch[1]) return ch;
        const sub = ch.querySelector(sel);
        if (sub) return sub;
      }
      return null;
    },
    insertBefore(node: FakeEl, ref: FakeEl | null) {
      node.remove();
      node.parentNode = this;
      node.parentElement = this;
      if (!ref) {
        this.children.push(node);
        return node;
      }
      const idx = this.children.indexOf(ref);
      if (idx >= 0) this.children.splice(idx, 0, node);
      else this.children.push(node);
      return node;
    },
    appendChild(node: FakeEl) {
      return this.insertBefore(node, null);
    },
    removeChild(node: FakeEl) {
      node.remove();
      return node;
    },
    append(...nodes: FakeEl[]) {
      for (const n of nodes) this.appendChild(n);
    },
    remove() {
      if (this.parentNode) {
        const idx = this.parentNode.children.indexOf(this);
        if (idx >= 0) this.parentNode.children.splice(idx, 1);
      }
      this.parentNode = null;
      this.parentElement = null;
    },
    scrollIntoView() {},
    addEventListener(type: string, fn: (e: unknown) => void) {
      const arr = listeners.get(type) ?? [];
      arr.push(fn);
      listeners.set(type, arr);
    },
    dispatchEvent(ev: { type: string }) {
      for (const fn of listeners.get(ev.type) ?? []) fn(ev);
      return true;
    },
    classList: {
      contains(cls: string) {
        return el.className.split(/\s+/).includes(cls);
      },
    },
  };
  return el;
}

test('bootstrapDocument & data-auto-attach work when document.currentScript is null (async / module)', () => {
  const html = makeFakeEl('html');
  const body = makeFakeEl('body');
  const scriptEl = makeFakeEl('script', {
    src: 'https://cdn.jsdelivr.net/npm/pgprism@0.1.0-beta.3/dist/pgprism.iife.js',
    async: '',
    'data-auto-attach': '',
    'data-mode': 'below',
    'data-theme': 'light',
    'data-view': 'tree',
  });
  const planPre = makeFakeEl(
    'pre',
    {},
    'Seq Scan on users  (cost=0.00..15.50 rows=550 width=32) (actual time=0.012..0.089 rows=550 loops=1)\n  Buffers: shared hit=8'
  );
  const sqlPre = makeFakeEl('pre', {}, 'SELECT id, email FROM users WHERE active = true;');
  html.appendChild(body);
  body.append(scriptEl, planPre, sqlPre);

  const mockDoc = {
    currentScript: null,
    documentElement: html,
    body,
    createElement(tag: string) {
      return makeFakeEl(tag);
    },
    querySelector(sel: string) {
      if (sel === 'script[data-auto-attach]') {
        return scriptEl.hasAttribute('data-auto-attach') ? scriptEl : null;
      }
      return null;
    },
    querySelectorAll(sel: string) {
      const pres = [planPre, sqlPre];
      if (sel === 'pre[data-pgprism]') return pres.filter((p) => p.hasAttribute('data-pgprism'));
      if (sel.includes('pre')) return pres;
      return [];
    },
  } as unknown as Document;

  const prevDoc = (globalThis as { document?: Document }).document;
  (globalThis as { document?: Document }).document = mockDoc;
  try {
    const cfg = resolveAutoAttachScriptConfig(mockDoc);
    assert.deepEqual(cfg, { mode: 'below', theme: 'light', view: 'tree' });

    const res = bootstrapDocument(mockDoc);
    assert.ok(res);
    assert.equal(res.attached, 1);
    assert.equal(planPre.getAttribute('data-pgprism-attached'), '1');
    assert.equal(sqlPre.getAttribute('data-pgprism-attached'), null);

    const mountedWrap = res.elements[0] as unknown as FakeEl;
    assert.equal(mountedWrap.className, 'pgp-attach-below');
    const pgPlan = mountedWrap.children[0]!;
    assert.equal(pgPlan.tagName, 'PG-PLAN');
    assert.equal(pgPlan.getAttribute('theme'), 'light');
    assert.equal(pgPlan.getAttribute('view'), 'tree');

    res.destroy();
    assert.equal(planPre.getAttribute('data-pgprism-attached'), null);
  } finally {
    if (prevDoc === undefined) delete (globalThis as { document?: Document }).document;
    else (globalThis as { document?: Document }).document = prevDoc;
  }

  // Plain synchronous <script> without data-auto-attach returns null even if querySelector could see something
  const plainScript = makeFakeEl('script', { src: 'pgprism.iife.js' });
  const syncNoAttrDoc = {
    currentScript: plainScript,
    querySelector: () => scriptEl,
  } as unknown as Document;
  assert.equal(resolveAutoAttachScriptConfig(syncNoAttrDoc), null);
});

test('auto theme detection reads computed background luminance, prefers-color-scheme, and respects overrides', () => {
  assert.deepEqual(parseCssColor('rgba(0, 0, 0, 0)'), null);
  assert.deepEqual(parseCssColor('transparent'), null);
  assert.deepEqual(parseCssColor('rgb(255 255 255 / 0.9)'), { r: 255, g: 255, b: 255, a: 0.9 });
  assert.ok(relativeLuminance(255, 255, 255) > 0.99);
  assert.ok(relativeLuminance(11, 14, 20) < 0.01);

  // Light page without data-theme renders light even if OS prefers dark
  assert.equal(resolveThemeFromBackgroundLayers(['rgba(0, 0, 0, 0)', 'rgb(248, 250, 252)'], false), 'light');
  // Faint black tint card over white body stays light via Porter-Duff compositing
  assert.equal(resolveThemeFromBackgroundLayers(['rgba(0, 0, 0, 0.05)', 'rgb(255, 255, 255)'], false), 'light');
  // Dark page without data-theme stays dark even if OS prefers light
  assert.equal(resolveThemeFromBackgroundLayers(['rgba(0, 0, 0, 0)', 'rgb(15, 23, 42)'], true), 'dark');
  // Transparent everywhere follows prefers-color-scheme: light
  assert.equal(resolveThemeFromBackgroundLayers(['rgba(0, 0, 0, 0)', 'transparent'], true), 'light');
  assert.equal(resolveThemeFromBackgroundLayers(['rgba(0, 0, 0, 0)', 'transparent'], false), 'dark');

  // Full resolveInitialTheme integration with DOM + computed style + explicit data-theme / .dark / .light overrides
  const html = makeFakeEl('html', {}, '', 'rgba(0, 0, 0, 0)');
  const body = makeFakeEl('body', {}, '', 'rgb(255, 255, 255)');
  const container = makeFakeEl('pg-plan', {}, '', 'rgba(0, 0, 0, 0)');
  html.appendChild(body);
  body.appendChild(container);

  const prevDoc = (globalThis as { document?: Document }).document;
  const prevWin = (globalThis as { window?: Window }).window;
  (globalThis as { document?: Document }).document = { documentElement: html, body } as unknown as Document;
  (globalThis as { window?: Window }).window = {
    getComputedStyle(el: FakeEl) {
      return { backgroundColor: el.style['backgroundColor'] || 'rgba(0, 0, 0, 0)' };
    },
    matchMedia() {
      return { matches: false };
    },
  } as unknown as Window;

  try {
    // Light body, no data-theme, OS prefers dark -> light!
    assert.equal(resolveInitialTheme(container as unknown as HTMLElement, 'auto'), 'light');

    // Explicit <html data-theme="dark"> overrides light body
    html.setAttribute('data-theme', 'dark');
    assert.equal(resolveInitialTheme(container as unknown as HTMLElement, 'auto'), 'dark');
    html.removeAttribute('data-theme');

    // Explicit .dark class on body overrides light background
    body.setAttribute('class', 'dark');
    assert.equal(resolveInitialTheme(container as unknown as HTMLElement, 'auto'), 'dark');
    body.setAttribute('class', '');

    // Explicit pref="dark" always wins
    assert.equal(resolveInitialTheme(container as unknown as HTMLElement, 'dark'), 'dark');
  } finally {
    if (prevDoc === undefined) delete (globalThis as { document?: Document }).document;
    else (globalThis as { document?: Document }).document = prevDoc;
    if (prevWin === undefined) delete (globalThis as { window?: Window }).window;
    else (globalThis as { window?: Window }).window = prevWin;
  }
});

test('showThemeToggle: false hides the Light/Dark mode button; it is shown by default', () => {
  const html = makeFakeEl('html', { 'data-theme': 'dark' });
  const body = makeFakeEl('body');
  html.appendChild(body);
  const prevDoc = (globalThis as { document?: Document }).document;
  (globalThis as { document?: Document }).document = {
    documentElement: html,
    body,
    createElement: (tag: string) => makeFakeEl(tag),
    createElementNS: (_ns: string, tag: string) => makeFakeEl(tag),
    createTextNode: (txt: string) => makeFakeEl('#text', {}, txt),
  } as unknown as Document;
  const texts = (el: FakeEl): string[] =>
    el.tagName === '#TEXT' ? [el.textContent] : el.children.flatMap((c) => texts(c));
  const plan = `Seq Scan on users  (cost=0.00..31.00 rows=550 width=32) (actual time=0.012..0.089 rows=550 loops=1)
  Buffers: shared hit=12`;
  const mount = (opts: { showThemeToggle?: boolean }) => {
    const container = makeFakeEl('div');
    body.appendChild(container);
    const handle = renderPlan(container as unknown as HTMLElement, plan, { useShadow: false, injectStyles: false, ...opts });
    return { container, handle };
  };
  try {
    const shown = mount({});
    assert.ok(texts(shown.container).includes('Light mode'));
    const hidden = mount({ showThemeToggle: false });
    const hiddenTexts = texts(hidden.container);
    assert.ok(hiddenTexts.includes('Breakdown'), 'header still rendered');
    assert.ok(!hiddenTexts.includes('Light mode') && !hiddenTexts.includes('Dark mode'));
    // the host can still switch the theme
    const root = (el: FakeEl): FakeEl | undefined =>
      el.classList.contains('pgp-root') ? el : el.children.map(root).find(Boolean);
    assert.equal(root(hidden.container)?.getAttribute('data-theme'), 'dark');
    hidden.handle.update(plan, { theme: 'light' });
    assert.equal(root(hidden.container)?.getAttribute('data-theme'), 'light');
    assert.ok(!texts(hidden.container).includes('Dark mode'));
    shown.handle.destroy();
    hidden.handle.destroy();
  } finally {
    if (prevDoc === undefined) delete (globalThis as { document?: Document }).document;
    else (globalThis as { document?: Document }).document = prevDoc;
  }
});

test('showCopyForLlm: false and copy-for-llm="false" hide the Copy for LLM button; it is shown by default', () => {
  const html = makeFakeEl('html', { 'data-theme': 'dark' });
  const body = makeFakeEl('body');
  html.appendChild(body);
  const prevDoc = (globalThis as { document?: Document }).document;
  const prevDocCtor = (globalThis as { Document?: typeof Document }).Document;
  const prevShadowCtor = (globalThis as { ShadowRoot?: typeof ShadowRoot }).ShadowRoot;
  class FakeDocument {}
  class FakeShadowRoot {}
  (globalThis as { Document?: typeof Document }).Document = FakeDocument as unknown as typeof Document;
  (globalThis as { ShadowRoot?: typeof ShadowRoot }).ShadowRoot = FakeShadowRoot as unknown as typeof ShadowRoot;
  (globalThis as { document?: Document }).document = {
    documentElement: html,
    body,
    createElement: (tag: string) => makeFakeEl(tag),
    createElementNS: (_ns: string, tag: string) => makeFakeEl(tag),
    createTextNode: (txt: string) => makeFakeEl('#text', {}, txt),
  } as unknown as Document;
  const texts = (el: FakeEl): string[] =>
    el.tagName === '#TEXT' ? [el.textContent] : el.children.flatMap((c) => texts(c));
  const find = (el: FakeEl, pred: (e: FakeEl) => boolean): FakeEl | undefined =>
    pred(el) ? el : el.children.map((c) => find(c, pred)).find(Boolean);
  const plan = `Seq Scan on users  (cost=0.00..31.00 rows=550 width=32) (actual time=0.012..0.089 rows=550 loops=1)
  Buffers: shared hit=12`;
  const mount = (opts: { showCopyForLlm?: boolean }) => {
    const container = makeFakeEl('div');
    body.appendChild(container);
    const handle = renderPlan(container as unknown as HTMLElement, plan, { useShadow: false, injectStyles: false, ...opts });
    return { container, handle };
  };
  const mountEl = (attrs: Record<string, string>) => {
    assert.ok(PgPlanElement.observedAttributes.includes('copy-for-llm'));
    const el = new PgPlanElement();
    const fake = makeFakeEl('pg-plan', attrs);
    Object.defineProperties(el, Object.getOwnPropertyDescriptors(fake));
    let sr: FakeEl | null = null;
    Object.defineProperty(el, 'shadowRoot', { get: () => sr });
    (el as unknown as { attachShadow: () => FakeEl }).attachShadow = () => {
      sr = makeFakeEl('#shadow-root');
      Object.setPrototypeOf(sr, FakeShadowRoot.prototype);
      return sr;
    };
    body.appendChild(el as unknown as FakeEl);
    el.connectedCallback();
    return { el, getShadow: () => sr! };
  };
  try {
    const shown = mount({});
    assert.ok(texts(shown.container).includes('Copy for LLM'));
    assert.ok(find(shown.container, (e) => e.classList.contains('pgp-sep')));

    const hidden = mount({ showCopyForLlm: false });
    const hiddenTexts = texts(hidden.container);
    assert.ok(hiddenTexts.includes('Table') && hiddenTexts.includes('Hot path'), 'toolbar still rendered');
    assert.ok(!hiddenTexts.includes('Copy for LLM'));
    assert.ok(!find(hidden.container, (e) => e.classList.contains('pgp-sep')), 'no trailing separator when hidden');

    // Preserved across update({}) and view switches, and restored when set back to true
    hidden.handle.update(plan, {});
    assert.ok(!texts(hidden.container).includes('Copy for LLM'));
    hidden.handle.setView('text');
    assert.ok(!texts(hidden.container).includes('Copy for LLM'));
    assert.equal(find(hidden.container, (e) => e.classList.contains('pgp-toolbar'))?.children.length, 1);
    hidden.handle.update(plan, { view: 'table', showCopyForLlm: true });
    assert.ok(texts(hidden.container).includes('Copy for LLM'));

    const elDefault = mountEl({ plan });
    assert.ok(texts(elDefault.getShadow()).includes('Copy for LLM'));

    const elHidden = mountEl({ plan, 'copy-for-llm': 'false' });
    assert.ok(!texts(elHidden.getShadow()).includes('Copy for LLM'));
    (elHidden.el as unknown as FakeEl).setAttribute('copy-for-llm', 'true');
    elHidden.el.attributeChangedCallback('copy-for-llm', 'false', 'true');
    assert.ok(texts(elHidden.getShadow()).includes('Copy for LLM'));
    (elHidden.el as unknown as FakeEl).setAttribute('copy-for-llm', 'false');
    elHidden.el.attributeChangedCallback('copy-for-llm', 'true', 'false');
    assert.ok(!texts(elHidden.getShadow()).includes('Copy for LLM'));

    shown.handle.destroy();
    hidden.handle.destroy();
    elDefault.el.disconnectedCallback();
    elHidden.el.disconnectedCallback();
  } finally {
    if (prevDoc === undefined) delete (globalThis as { document?: Document }).document;
    else (globalThis as { document?: Document }).document = prevDoc;
    if (prevDocCtor === undefined) delete (globalThis as { Document?: typeof Document }).Document;
    else (globalThis as { Document?: typeof Document }).Document = prevDocCtor;
    if (prevShadowCtor === undefined) delete (globalThis as { ShadowRoot?: typeof ShadowRoot }).ShadowRoot;
    else (globalThis as { ShadowRoot?: typeof ShadowRoot }).ShadowRoot = prevShadowCtor;
  }
});

test('expandDiagnostics opens the Diagnostics list when the plan has findings', () => {
  const html = makeFakeEl('html', { 'data-theme': 'dark' });
  const body = makeFakeEl('body');
  html.appendChild(body);
  const prevDoc = (globalThis as { document?: Document }).document;
  (globalThis as { document?: Document }).document = {
    documentElement: html,
    body,
    createElement: (tag: string) => makeFakeEl(tag),
    createElementNS: (_ns: string, tag: string) => makeFakeEl(tag),
    createTextNode: (txt: string) => makeFakeEl('#text', {}, txt),
  } as unknown as Document;
  const texts = (el: FakeEl): string[] =>
    el.tagName === '#TEXT' ? [el.textContent] : el.children.flatMap((c) => texts(c));
  const hasList = (el: FakeEl): boolean =>
    el.classList.contains('pgp-diag-list') || el.children.some(hasList);
  const clean = `Seq Scan on users  (cost=0.00..31.00 rows=550 width=32) (actual time=0.012..0.089 rows=550 loops=1)
  Buffers: shared hit=12`;
  const mount = (plan: string, opts: { expandDiagnostics?: boolean }) => {
    const container = makeFakeEl('div');
    body.appendChild(container);
    const handle = renderPlan(container as unknown as HTMLElement, plan, { useShadow: false, injectStyles: false, ...opts });
    return { container, handle };
  };
  try {
    assert.ok(diagnosePlan(parsePlan(CORRELATED_SUBPLANS_PLAN)).length > 0, 'fixture has findings');
    const byDefault = mount(CORRELATED_SUBPLANS_PLAN, {});
    assert.ok(!hasList(byDefault.container), 'collapsed by default');
    assert.ok(texts(byDefault.container).includes('Show'));
    const open = mount(CORRELATED_SUBPLANS_PLAN, { expandDiagnostics: true });
    assert.ok(hasList(open.container), 'list shown');
    assert.ok(texts(open.container).includes('Hide'));
    // a new plan keeps the host's choice
    open.handle.update(CORRELATED_SUBPLANS_PLAN, {});
    assert.ok(hasList(open.container), 'still open after update');
    const none = mount(clean, { expandDiagnostics: true });
    assert.ok(!hasList(none.container) && texts(none.container).includes('Diagnostics: no issues flagged'));
    for (const m of [byDefault, open, none]) m.handle.destroy();
  } finally {
    if (prevDoc === undefined) delete (globalThis as { document?: Document }).document;
    else (globalThis as { document?: Document }).document = prevDoc;
  }
});

test('Buffers tile shows dirtied/written and the shared/local/temp split', () => {
  const html = makeFakeEl('html', { 'data-theme': 'dark' });
  const body = makeFakeEl('body');
  html.appendChild(body);
  const prevDoc = (globalThis as { document?: Document }).document;
  (globalThis as { document?: Document }).document = {
    documentElement: html,
    body,
    createElement: (tag: string) => makeFakeEl(tag),
    createElementNS: (_ns: string, tag: string) => makeFakeEl(tag),
    createTextNode: (txt: string) => makeFakeEl('#text', {}, txt),
  } as unknown as Document;
  const texts = (el: FakeEl): string[] =>
    el.tagName === '#TEXT' ? [el.textContent] : el.children.flatMap((c) => texts(c));
  const find = (el: FakeEl, pred: (e: FakeEl) => boolean): FakeEl | undefined =>
    pred(el) ? el : el.children.map((c) => find(c, pred)).find(Boolean);
  const plan = `Update on t  (cost=0.00..31.00 rows=0 width=0) (actual time=0.500..0.500 rows=0 loops=1)
  Buffers: shared hit=100 read=28 dirtied=12 written=4, temp read=128 written=128
  ->  Seq Scan on t  (cost=0.00..31.00 rows=550 width=10) (actual time=0.012..0.089 rows=550 loops=1)
        Buffers: shared hit=100 read=28
Execution Time: 0.600 ms`;
  try {
    const container = makeFakeEl('div');
    body.appendChild(container);
    const handle = renderPlan(container as unknown as HTMLElement, plan, { useShadow: false, injectStyles: false });
    const tile = find(container, (e) => e.classList.contains('pgp-stat') && texts(e).includes('Buffers'));
    assert.ok(tile, 'Buffers tile');
    const tileText = texts(tile).join(' ');
    assert.match(tileText, /128 KiB dirtied\/written/);
    assert.equal(
      tile.getAttribute('title'),
      'Shared: hit 800 KiB, read 224 KiB, dirtied 96 KiB, written 32 KiB\nTemp: read 1 MiB, written 1 MiB'
    );
    handle.destroy();
  } finally {
    if (prevDoc === undefined) delete (globalThis as { document?: Document }).document;
    else (globalThis as { document?: Document }).document = prevDoc;
  }
});

test('renderPlan exposes selectedNode, onStateChange, pgprism:state, setMetric, and getState', () => {
  const html = makeFakeEl('html', { 'data-theme': 'dark' });
  const body = makeFakeEl('body');
  const container = makeFakeEl('div');
  html.appendChild(body);
  body.appendChild(container);

  const prevDoc = (globalThis as { document?: Document }).document;
  (globalThis as { document?: Document }).document = {
    documentElement: html,
    body,
    createElement(tag: string) {
      return makeFakeEl(tag);
    },
    createElementNS(_ns: string, tag: string) {
      return makeFakeEl(tag);
    },
    createTextNode(txt: string) {
      return makeFakeEl('#text', {}, txt);
    },
  } as unknown as Document;

  const plan = `Limit  (cost=0.00..15.50 rows=5 width=32) (actual time=0.020..0.095 rows=5 loops=1)
  Buffers: shared hit=12
  ->  Seq Scan on users  (cost=0.00..31.00 rows=550 width=32) (actual time=0.012..0.089 rows=550 loops=1)
        Buffers: shared hit=12`;

  const stateEvents: PlanState[] = [];
  const domEvents: PlanState[] = [];
  const selectedNodes: Array<string | null> = [];
  container.addEventListener('pgprism:state', (e) => {
    domEvents.push((e as CustomEvent<PlanState>).detail);
  });

  try {
    const handle = renderPlan(container as unknown as HTMLElement, plan, {
      useShadow: false,
      injectStyles: false,
      selectedNode: 'n1',
      onStateChange: (s) => stateEvents.push(s),
      onSelectNode: (n) => selectedNodes.push(n ? n.id : null),
    });

    assert.deepEqual(handle.getState(), { view: 'table', metric: 'buffers', selectedNodeId: 'n1' });

    handle.setMetric('exclusiveTime');
    assert.deepEqual(handle.getState(), { view: 'table', metric: 'exclusiveTime', selectedNodeId: 'n1' });
    assert.deepEqual(stateEvents.at(-1), { view: 'table', metric: 'exclusiveTime', selectedNodeId: 'n1' });
    assert.deepEqual(domEvents.at(-1), { view: 'table', metric: 'exclusiveTime', selectedNodeId: 'n1' });

    handle.setMetric('auto');
    assert.deepEqual(handle.getState(), { view: 'table', metric: 'buffers', selectedNodeId: 'n1' });

    handle.setView('flame');
    assert.deepEqual(handle.getState(), { view: 'flame', metric: 'buffers', selectedNodeId: 'n1' });
    assert.deepEqual(domEvents.at(-1), { view: 'flame', metric: 'buffers', selectedNodeId: 'n1' });

    handle.selectNode(null);
    assert.deepEqual(handle.getState(), { view: 'flame', metric: 'buffers', selectedNodeId: null });
    assert.deepEqual(selectedNodes, [null]);
    assert.deepEqual(stateEvents.at(-1), { view: 'flame', metric: 'buffers', selectedNodeId: null });

    // Unknown selectedNode sanitizes cleanly to null during update()
    handle.update(plan, { selectedNode: 'does-not-exist', view: 'tree', metric: 'rows' });
    assert.deepEqual(handle.getState(), { view: 'tree', metric: 'rows', selectedNodeId: null });

    handle.destroy();
  } finally {
    if (prevDoc === undefined) delete (globalThis as { document?: Document }).document;
    else (globalThis as { document?: Document }).document = prevDoc;
  }
});

test('custom metric dropdown opens, updates state + onStateChange, handles Escape/outside-click/Shadow DOM, and cleans up listeners', () => {
  const html = makeFakeEl('html', { 'data-theme': 'dark' });
  const body = makeFakeEl('body');
  html.appendChild(body);
  const prevDoc = (globalThis as { document?: Document }).document;
  const prevWin = (globalThis as { window?: Window }).window;
  const prevDocCtor = (globalThis as { Document?: typeof Document }).Document;
  const prevShadowCtor = (globalThis as { ShadowRoot?: typeof ShadowRoot }).ShadowRoot;
  class FakeDocument {}
  class FakeShadowRoot {}
  (globalThis as { Document?: typeof Document }).Document = FakeDocument as unknown as typeof Document;
  (globalThis as { ShadowRoot?: typeof ShadowRoot }).ShadowRoot = FakeShadowRoot as unknown as typeof ShadowRoot;

  let focusedEl: FakeEl | null = null;
  const makeTrackedEl = (tag: string): FakeEl => {
    const el = makeFakeEl(tag) as FakeEl & { focus?: () => void };
    el.focus = () => {
      focusedEl = el;
    };
    const origQuery = el.querySelector.bind(el);
    el.querySelector = (sel: string) => {
      if (sel === '.pgp-dropdown-trigger') {
        const walk = (n: FakeEl): FakeEl | null => {
          if (n.classList.contains('pgp-dropdown-trigger')) return n;
          for (const c of n.children) {
            const hit = walk(c);
            if (hit) return hit;
          }
          return null;
        };
        return walk(el);
      }
      return origQuery(sel);
    };
    return el;
  };

  const docListeners = new Map<string, Set<(e: unknown) => void>>();
  const doc = {
    documentElement: html,
    body,
    createElement: (tag: string) => makeTrackedEl(tag),
    createElementNS: (_ns: string, tag: string) => makeTrackedEl(tag),
    createTextNode: (txt: string) => makeFakeEl('#text', {}, txt),
    addEventListener: (type: string, fn: (e: unknown) => void) => {
      let set = docListeners.get(type);
      if (!set) {
        set = new Set();
        docListeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener: (type: string, fn: (e: unknown) => void) => {
      docListeners.get(type)?.delete(fn);
    },
    dispatchEvent: (ev: { type: string }) => {
      for (const fn of [...(docListeners.get(ev.type) ?? [])]) fn(ev);
      return true;
    },
  };
  (globalThis as { document?: Document }).document = doc as unknown as Document;

  const docCount = (type: string) => docListeners.get(type)?.size ?? 0;
  const assertNoDocListeners = () => {
    assert.equal(docCount('pointerdown'), 0, 'pointerdown listener leaked');
    assert.equal(docCount('click'), 0, 'click listener leaked');
    assert.equal(docCount('keydown'), 0, 'keydown listener leaked');
  };
  const texts = (el: FakeEl): string[] =>
    el.tagName === '#TEXT' ? [el.textContent] : el.children.flatMap((c) => texts(c));
  const find = (el: FakeEl, pred: (e: FakeEl) => boolean): FakeEl | undefined =>
    pred(el) ? el : el.children.map((c) => find(c, pred)).find(Boolean);
  const findAll = (el: FakeEl, pred: (e: FakeEl) => boolean): FakeEl[] =>
    [...(pred(el) ? [el] : []), ...el.children.flatMap((c) => findAll(c, pred))];

  const plan = `Seq Scan on users  (cost=0.00..31.00 rows=550 width=32) (actual time=0.012..0.089 rows=550 loops=1)
  Buffers: shared hit=12`;
  const stateEvents: PlanState[] = [];
  const keyEv = (key: string, extra: Record<string, unknown> = {}) => ({
    type: 'keydown',
    key,
    preventDefault() {},
    stopPropagation() {},
    ...extra,
  });

  try {
    const container = makeTrackedEl('div');
    body.appendChild(container);
    const handle = renderPlan(container as unknown as HTMLElement, plan, {
      useShadow: false,
      injectStyles: false,
      onStateChange: (s) => stateEvents.push(s),
    });

    const getParts = (root: FakeEl) => {
      const dropdown = find(root, (e) => e.classList.contains('pgp-dropdown'))!;
      const trigger = find(root, (e) => e.classList.contains('pgp-dropdown-trigger'))!;
      const menu = find(root, (e) => e.classList.contains('pgp-dropdown-menu'))!;
      const options = findAll(menu, (e) => e.getAttribute('role') === 'option');
      return { dropdown, trigger, menu, options };
    };

    let parts = getParts(container);
    assert.ok(parts.trigger.classList.contains('pgp-select'));
    assert.equal(parts.trigger.getAttribute('aria-haspopup'), 'listbox');
    assert.equal(parts.trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(parts.trigger.getAttribute('aria-label'), 'Metric');
    assert.equal(parts.menu.getAttribute('role'), 'listbox');
    assert.equal(parts.menu.hidden, true);
    assert.equal(parts.options.length, 7);
    assert.ok(texts(parts.trigger).includes('Buffers (all)'));
    assertNoDocListeners();

    // Open dropdown via trigger click
    parts.trigger.dispatchEvent({ type: 'click' });
    assert.equal(parts.trigger.getAttribute('aria-expanded'), 'true');
    assert.equal(parts.menu.hidden, false);
    assert.equal(focusedEl, parts.options.find((o) => o.getAttribute('data-value') === 'buffers'));
    assert.equal(docCount('click'), 1);
    assert.equal(docCount('pointerdown'), 1);
    assert.equal(docCount('keydown'), 1);

    // Click inside dropdown keeps it open; click outside closes and cleans up
    doc.dispatchEvent({ type: 'click', composedPath: () => [parts.trigger, parts.dropdown, container, body, html, doc] } as unknown as { type: string });
    assert.equal(parts.menu.hidden, false);
    doc.dispatchEvent({ type: 'pointerdown', composedPath: () => [body, html, doc] } as unknown as { type: string });
    assert.equal(parts.menu.hidden, true);
    assert.equal(parts.trigger.getAttribute('aria-expanded'), 'false');
    assertNoDocListeners();

    // Keyboard: ArrowDown, ArrowUp, Escape closes and focuses trigger
    parts.trigger.dispatchEvent({ type: 'click' });
    parts.menu.dispatchEvent(keyEv('ArrowDown', { target: focusedEl }));
    assert.equal(focusedEl, parts.options.find((o) => o.getAttribute('data-value') === 'diskReads'));
    parts.menu.dispatchEvent(keyEv('ArrowUp', { target: focusedEl }));
    assert.equal(focusedEl, parts.options.find((o) => o.getAttribute('data-value') === 'buffers'));
    parts.menu.dispatchEvent(keyEv('Escape'));
    assert.equal(parts.menu.hidden, true);
    assert.equal(parts.trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(focusedEl, parts.trigger);
    assertNoDocListeners();

    // Selecting an option via pointer click updates metric + onStateChange without flashing focus on rebuilt trigger
    parts.trigger.dispatchEvent({ type: 'click' });
    const exclOpt = parts.options.find((o) => o.getAttribute('data-value') === 'exclusiveTime')!;
    exclOpt.dispatchEvent({ type: 'click' });
    assert.deepEqual(handle.getState(), { view: 'table', metric: 'exclusiveTime', selectedNodeId: null });
    assert.deepEqual(stateEvents.at(-1), { view: 'table', metric: 'exclusiveTime', selectedNodeId: null });
    assertNoDocListeners();

    parts = getParts(container);
    assert.ok(texts(parts.trigger).includes('Exclusive time'));
    assert.equal(parts.trigger.getAttribute('aria-expanded'), 'false');
    assert.notEqual(focusedEl, parts.trigger, 'pointer click must not focus rebuilt trigger');

    // Keyboard End + Enter and Home + Space restore focus to rebuilt trigger, and Tab closes
    parts.trigger.dispatchEvent({ type: 'click' });
    parts.menu.dispatchEvent(keyEv('End', { target: focusedEl }));
    assert.equal(focusedEl, parts.options.find((o) => o.getAttribute('data-value') === 'cost'));
    parts.menu.dispatchEvent(keyEv('Enter', { target: focusedEl }));
    assert.equal(handle.getState().metric, 'cost');
    assert.equal(stateEvents.at(-1)?.metric, 'cost');
    assertNoDocListeners();

    parts = getParts(container);
    assert.equal(focusedEl, parts.trigger, 'keyboard Enter selection restores focus to rebuilt trigger');

    parts.trigger.dispatchEvent({ type: 'click' });
    parts.menu.dispatchEvent(keyEv('Home', { target: focusedEl }));
    parts.menu.dispatchEvent(keyEv(' ', { target: focusedEl }));
    assert.equal(handle.getState().metric, 'exclusiveTime');
    parts = getParts(container);
    assert.equal(focusedEl, parts.trigger, 'keyboard Space selection restores focus to rebuilt trigger');

    // Right-edge clipping guard flips to right: 0 when menu overflows .pgp-root or viewport
    assert.match(PGPRISM_CSS, /\.pgp-dropdown-item\[aria-selected="true"\]\s*\{[^}]*color:\s*var\(--pgp-ink\);/);
    assert.match(PGPRISM_CSS, /\.pgp-dropdown-item\[aria-selected="true"\]:hover[\s\S]*?background:\s*var\(--pgp-surface-2\);/);
    assert.match(PGPRISM_CSS, /\.pgp-dropdown-menu\.pgp-dropdown-menu-right\s*\{[^}]*left:\s*auto;\s*right:\s*0;/);

    const rootEl = find(container, (e) => e.classList.contains('pgp-root'))!;
    let rootRight = 375;
    (rootEl as unknown as { getBoundingClientRect: () => { left: number; right: number; width: number } }).getBoundingClientRect =
      () => ({ left: 0, right: rootRight, width: rootRight });
    (parts.trigger as unknown as { getBoundingClientRect: () => { left: number; right: number; width: number } }).getBoundingClientRect =
      () => ({ left: 290, right: 360, width: 70 });
    (parts.menu as unknown as { getBoundingClientRect: () => { left: number; right: number; width: number } }).getBoundingClientRect =
      () => ({ left: 290, right: 440, width: 150 });

    parts.trigger.dispatchEvent({ type: 'click' });
    assert.ok(parts.menu.classList.contains('pgp-dropdown-menu-right'), 'aligns right when menu overflows .pgp-root');
    parts.menu.dispatchEvent(keyEv('Escape'));

    rootRight = 800;
    parts.trigger.dispatchEvent({ type: 'click' });
    assert.ok(!parts.menu.classList.contains('pgp-dropdown-menu-right'), 'resets to left when menu fits inside .pgp-root');
    parts.menu.dispatchEvent(keyEv('Escape'));

    (globalThis as { window?: Window }).window = { innerWidth: 400 } as unknown as Window;
    parts.trigger.dispatchEvent({ type: 'click' });
    assert.ok(parts.menu.classList.contains('pgp-dropdown-menu-right'), 'aligns right when menu overflows viewport');
    parts.menu.dispatchEvent(keyEv('Escape'));
    if (prevWin === undefined) delete (globalThis as { window?: Window }).window;
    else (globalThis as { window?: Window }).window = prevWin;

    parts.trigger.dispatchEvent({ type: 'click' });
    parts.menu.dispatchEvent(keyEv('Tab', { shiftKey: false }));
    assert.equal(parts.menu.hidden, true);
    assertNoDocListeners();

    // View switch (re-render) while dropdown is open cleans up listeners
    parts.trigger.dispatchEvent({ type: 'click' });
    assert.equal(docCount('click'), 1);
    handle.setView('flame');
    assertNoDocListeners();

    // destroy() while dropdown is open cleans up listeners
    handle.setView('table');
    parts = getParts(container);
    parts.trigger.dispatchEvent({ type: 'click' });
    assert.equal(docCount('click'), 1);
    handle.destroy();
    assertNoDocListeners();

    // Shadow DOM (<pg-plan>): composedPath handles clicks inside and outside shadow root
    const pgEl = new PgPlanElement();
    const fakeHost = makeFakeEl('pg-plan', { plan });
    Object.defineProperties(pgEl, Object.getOwnPropertyDescriptors(fakeHost));
    let sr: FakeEl | null = null;
    Object.defineProperty(pgEl, 'shadowRoot', { get: () => sr });
    (pgEl as unknown as { attachShadow: () => FakeEl }).attachShadow = () => {
      sr = makeFakeEl('#shadow-root');
      Object.setPrototypeOf(sr, FakeShadowRoot.prototype);
      return sr;
    };
    body.appendChild(pgEl as unknown as FakeEl);
    pgEl.connectedCallback();

    const srParts = getParts(sr!);
    srParts.trigger.dispatchEvent({ type: 'click' });
    assert.equal(srParts.menu.hidden, false);
    assert.equal(docCount('click'), 1);

    // Click inside Shadow DOM on dropdown keeps it open
    doc.dispatchEvent({
      type: 'click',
      composedPath: () => [srParts.trigger, srParts.dropdown, sr!, pgEl, body, html, doc],
    } as unknown as { type: string });
    assert.equal(srParts.menu.hidden, false);

    // Click inside Shadow DOM outside dropdown closes it
    const otherShadowChild = makeFakeEl('div');
    doc.dispatchEvent({
      type: 'click',
      composedPath: () => [otherShadowChild, sr!, pgEl, body, html, doc],
    } as unknown as { type: string });
    assert.equal(srParts.menu.hidden, true);
    assertNoDocListeners();

    // disconnectedCallback() while open cleans up listeners
    srParts.trigger.dispatchEvent({ type: 'click' });
    assert.equal(docCount('click'), 1);
    pgEl.disconnectedCallback();
    assertNoDocListeners();
  } finally {
    if (prevDoc === undefined) delete (globalThis as { document?: Document }).document;
    else (globalThis as { document?: Document }).document = prevDoc;
    if (prevWin === undefined) delete (globalThis as { window?: Window }).window;
    else (globalThis as { window?: Window }).window = prevWin;
    if (prevDocCtor === undefined) delete (globalThis as { Document?: typeof Document }).Document;
    else (globalThis as { Document?: typeof Document }).Document = prevDocCtor;
    if (prevShadowCtor === undefined) delete (globalThis as { ShadowRoot?: typeof ShadowRoot }).ShadowRoot;
    else (globalThis as { ShadowRoot?: typeof ShadowRoot }).ShadowRoot = prevShadowCtor;
  }
});
