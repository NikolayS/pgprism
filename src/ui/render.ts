import { comparePlans, type ComparisonSide } from '../compare';
import { analyzePlan } from '../diagnostics';
import { renderComparisonPanel } from './view-comparison';
import { formatForLLM } from '../format-llm';
import { PGPRISM_CSS } from '../styles';
import type {
  MetricMode,
  ParsedExplain,
  PlanNode,
  PlanState,
  RenderOptions,
  ThemeMode,
  ViewMode,
} from '../types';
import {
  formatBlocks,
  formatCompactCount,
  formatKbAsIec,
  formatMs,
  sumBufferBlocks,
} from '../units';
import { clearNode, h, makeCopyButton } from './dom';
import { renderInspector } from './inspector';
import { renderBreakdownPanel } from './view-breakdown';
import { renderDiagnosticsStrip } from './view-diagnostics';
import { renderFlameView } from './view-flame';
import { renderTableView } from './view-table';
import { renderCodeView } from './view-text';
import { renderTreeView } from './view-tree';

export interface PlanHandle {
  update: (nextPlan: string | unknown, nextOptions?: RenderOptions) => void;
  selectNode: (nodeId: string | null) => void;
  setView: (view: ViewMode) => void;
  setMetric: (metric: MetricMode | 'auto') => void;
  setTheme: (theme: 'dark' | 'light') => void;
  getState: () => PlanState;
  destroy: () => void;
  readonly parsed: ParsedExplain;
}

const SHEET_CACHE = new WeakMap<Document | ShadowRoot, boolean>();
let sharedSheet: CSSStyleSheet | null = null;

function mountStyles(target: Document | ShadowRoot, nonce?: string): void {
  if (SHEET_CACHE.has(target)) return;
  SHEET_CACHE.set(target, true);

  if (
    typeof CSSStyleSheet !== 'undefined' &&
    'replaceSync' in CSSStyleSheet.prototype &&
    'adoptedStyleSheets' in target
  ) {
    try {
      if (!sharedSheet) {
        sharedSheet = new CSSStyleSheet();
        sharedSheet.replaceSync(PGPRISM_CSS);
      }
      const existing = target.adoptedStyleSheets ?? [];
      if (!existing.includes(sharedSheet)) {
        target.adoptedStyleSheets = [...existing, sharedSheet];
      }
      return;
    } catch {
      // Fallback to <style> below if adoptedStyleSheets is restricted
    }
  }

  const styleEl = document.createElement('style');
  styleEl.setAttribute('data-pgprism', '1');
  if (nonce) styleEl.setAttribute('nonce', nonce);
  styleEl.textContent = PGPRISM_CSS;
  if (target instanceof Document) {
    target.head.appendChild(styleEl);
  } else {
    target.appendChild(styleEl);
  }
}

export function parseCssColor(color: string): { r: number; g: number; b: number; a: number } | null {
  const s = color.trim().toLowerCase();
  if (!s || s === 'transparent') return null;

  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(s);
  if (hex) {
    const h = hex[1]!;
    if (h.length === 3 || h.length === 4) {
      const r = parseInt(h[0]! + h[0]!, 16);
      const g = parseInt(h[1]! + h[1]!, 16);
      const b = parseInt(h[2]! + h[2]!, 16);
      const a = h.length === 4 ? parseInt(h[3]! + h[3]!, 16) / 255 : 1;
      return a <= 0.01 ? null : { r, g, b, a };
    }
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return a <= 0.01 ? null : { r, g, b, a };
  }

  const fn = /^rgba?\(([^)]+)\)$/.exec(s);
  if (!fn) return null;
  const body = fn[1]!.trim();

  const parseChan = (tok: string): number | null => {
    if (tok.endsWith('%')) {
      const n = Number.parseFloat(tok.slice(0, -1));
      return Number.isFinite(n) ? (n / 100) * 255 : null;
    }
    const n = Number.parseFloat(tok);
    return Number.isFinite(n) ? n : null;
  };
  const parseAlpha = (tok: string | undefined): number | null => {
    if (tok === undefined) return 1;
    if (tok.endsWith('%')) {
      const n = Number.parseFloat(tok.slice(0, -1));
      return Number.isFinite(n) ? Math.max(0, Math.min(1, n / 100)) : null;
    }
    const n = Number.parseFloat(tok);
    return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : null;
  };

  let rgbParts: string[];
  let alphaPart: string | undefined;
  if (body.includes(',')) {
    const parts = body.split(',').map((p) => p.trim());
    if (parts.length < 3 || parts.length > 4) return null;
    rgbParts = parts.slice(0, 3);
    alphaPart = parts[3];
  } else {
    const [rgbSide, slashAlpha] = body.split('/').map((p) => p.trim());
    const parts = (rgbSide ?? '').split(/\s+/).filter(Boolean);
    if (parts.length !== 3) return null;
    rgbParts = parts;
    alphaPart = slashAlpha;
  }

  const r = parseChan(rgbParts[0]!);
  const g = parseChan(rgbParts[1]!);
  const b = parseChan(rgbParts[2]!);
  const a = parseAlpha(alphaPart);
  if (r === null || g === null || b === null || a === null || a <= 0.01) return null;
  return {
    r: Math.max(0, Math.min(255, r)),
    g: Math.max(0, Math.min(255, g)),
    b: Math.max(0, Math.min(255, b)),
    a,
  };
}

export function relativeLuminance(r: number, g: number, b: number): number {
  const lin = (c: number): number => {
    const s = Math.max(0, Math.min(255, c)) / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function resolveThemeFromBackgroundLayers(layers: string[], prefersLight: boolean): 'dark' | 'light' {
  const stack: Array<{ r: number; g: number; b: number; a: number }> = [];
  let hitOpaque = false;
  for (const bg of layers) {
    const parsed = parseCssColor(bg);
    if (!parsed) continue;
    stack.push(parsed);
    if (parsed.a >= 0.99) {
      hitOpaque = true;
      break;
    }
  }

  if (stack.length === 0) {
    return prefersLight ? 'light' : 'dark';
  }

  let r = prefersLight ? 255 : 11;
  let g = prefersLight ? 255 : 14;
  let b = prefersLight ? 255 : 20;
  let start = stack.length - 1;
  if (hitOpaque) {
    const base = stack[start]!;
    r = base.r;
    g = base.g;
    b = base.b;
    start--;
  }
  for (let i = start; i >= 0; i--) {
    const top = stack[i]!;
    r = top.r * top.a + r * (1 - top.a);
    g = top.g * top.a + g * (1 - top.a);
    b = top.b * top.a + b * (1 - top.a);
  }
  return relativeLuminance(r, g, b) > 0.5 ? 'light' : 'dark';
}

function classThemeOf(el: Element | null | undefined): 'dark' | 'light' | null {
  if (!el?.classList) return null;
  if (el.classList.contains('dark')) return 'dark';
  if (el.classList.contains('light')) return 'light';
  return null;
}

export function resolveInitialTheme(container: HTMLElement, pref?: ThemeMode): 'dark' | 'light' {
  if (pref === 'dark' || pref === 'light') return pref;

  const closestTheme = container.closest?.('[data-theme]')?.getAttribute('data-theme');
  if (closestTheme === 'light' || closestTheme === 'dark') return closestTheme;
  if (typeof document !== 'undefined') {
    const bodyTheme = document.body?.getAttribute('data-theme');
    if (bodyTheme === 'light' || bodyTheme === 'dark') return bodyTheme;
    const docTheme = document.documentElement?.getAttribute('data-theme');
    if (docTheme === 'light' || docTheme === 'dark') return docTheme;
  }

  // Check explicit .dark / .light class on ancestors, body, or html
  let cur: Element | null = container;
  while (cur) {
    const ct = classThemeOf(cur);
    if (ct) return ct;
    cur = cur.parentElement;
  }
  if (typeof document !== 'undefined') {
    const bodyCls = classThemeOf(document.body);
    if (bodyCls) return bodyCls;
    const docCls = classThemeOf(document.documentElement);
    if (docCls) return docCls;
  }

  // Fall back to computed host background luminance, then prefers-color-scheme: light
  const prefersLight =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? Boolean(window.matchMedia('(prefers-color-scheme: light)')?.matches)
      : false;

  const bgLayers: string[] = [];
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const seen = new Set<Element>();
    let node: Element | null = container;
    while (node) {
      seen.add(node);
      bgLayers.push(window.getComputedStyle(node).backgroundColor);
      node = node.parentElement;
    }
    if (typeof document !== 'undefined') {
      if (document.body && !seen.has(document.body)) {
        bgLayers.push(window.getComputedStyle(document.body).backgroundColor);
      }
      if (document.documentElement && !seen.has(document.documentElement)) {
        bgLayers.push(window.getComputedStyle(document.documentElement).backgroundColor);
      }
    }
  }

  return resolveThemeFromBackgroundLayers(bgLayers, prefersLight);
}

function findNode(root: PlanNode, id: string | null): PlanNode | null {
  if (!id) return null;
  if (root.id === id) return root;
  for (const c of root.plans) {
    const f = findNode(c, id);
    if (f) return f;
  }
  return null;
}

function collectParentIds(node: PlanNode, acc: Set<string>): void {
  if (node.plans.length > 0) {
    acc.add(node.id);
    for (const c of node.plans) collectParentIds(c, acc);
  }
}

function renderSummary(
  parsed: ParsedExplain,
  theme: 'dark' | 'light',
  breakdownExpanded: boolean,
  onToggleBreakdown: () => void,
  onToggleTheme: () => void,
  showThemeToggle: boolean
): HTMLElement {
  const stats = h('div', { className: 'pgp-stats' });
  const addStat = (label: string, val: string, sub?: string, tip?: string) => {
    stats.appendChild(
      h(
        'div',
        { className: 'pgp-stat', title: tip },
        h('span', { className: 'pgp-stat-lbl' }, label),
        h('span', { className: 'pgp-stat-val' }, val, sub ? h('span', { className: 'pgp-stat-sub' }, sub) : null)
      )
    );
  };

  if (parsed.executionTimeMs !== undefined) {
    addStat('Execution time', formatMs(parsed.executionTimeMs));
  } else if (parsed.hasTiming) {
    addStat('Total time', formatMs(parsed.effectiveTotalTimeMs));
  } else if (parsed.hasCosts) {
    addStat('Total cost', parsed.effectiveTotalCost.toFixed(2));
  }

  if (parsed.effectiveTotalIoMs > 0) {
    const r = parsed.plan.ioTimings?.totalReadMs ?? 0;
    const w = parsed.plan.ioTimings?.totalWriteMs ?? 0;
    if (parsed.hasTiming && parsed.effectiveTotalTimeMs > 0) {
      const ioPct = Math.min(100, (parsed.effectiveTotalIoMs / parsed.effectiveTotalTimeMs) * 100);
      const cpuPct = Math.max(0, 100 - ioPct);
      addStat(
        'CPU* / I/O split',
        `${cpuPct.toFixed(0)}% / ${ioPct.toFixed(0)}%`,
        `${formatMs(parsed.effectiveTotalCpuMs)} · ${formatMs(parsed.effectiveTotalIoMs)}`,
        `CPU* = execution minus tracked I/O time (read ${formatMs(r)}, write ${formatMs(w)})`
      );
    } else {
      addStat('I/O time', formatMs(parsed.effectiveTotalIoMs), `r ${formatMs(r)} / w ${formatMs(w)}`);
    }
  }

  if (parsed.planningTimeMs !== undefined) {
    const pMem =
      parsed.planning?.memoryUsedKb !== undefined
        ? `${formatKbAsIec(parsed.planning.memoryUsedKb)} mem`
        : undefined;
    addStat('Planning time', formatMs(parsed.planningTimeMs), pMem);
  }

  if (parsed.hasBuffers) {
    const b = parsed.plan.buffers;
    const sharedTotal = b.shared.hit + b.shared.read;
    const hitPct = sharedTotal > 0 ? `${((b.shared.hit / sharedTotal) * 100).toFixed(1)}% hit` : undefined;
    const totalIoBlks = sumBufferBlocks(b);
    const tempBlks = b.temp.read + b.temp.written;
    const writeBlks = b.shared.dirtied + b.shared.written + b.local.dirtied + b.local.written;
    const subBits = [
      hitPct,
      tempBlks > 0 ? `${formatBlocks(tempBlks)} temp` : undefined,
      writeBlks > 0 ? `${formatBlocks(writeBlks)} dirtied/written` : undefined,
    ]
      .filter(Boolean)
      .join(' · ');
    // Same split as Joe's "Shared buffers" statistics, in the tile's tooltip
    const split = (name: string, g: { hit?: number; read: number; dirtied?: number; written: number }) => {
      const parts = (['hit', 'read', 'dirtied', 'written'] as const)
        .filter((k) => (g[k] ?? 0) > 0)
        .map((k) => `${k} ${formatBlocks(g[k] ?? 0)}`);
      return parts.length > 0 ? `${name}: ${parts.join(', ')}` : undefined;
    };
    const tip = [split('Shared', b.shared), split('Local', b.local), split('Temp', b.temp)].filter(Boolean).join('\n');
    addStat('Buffers', formatBlocks(totalIoBlks), subBits || undefined, tip || undefined);
  }

  const rowVal = parsed.isAnalyze
    ? formatCompactCount(parsed.plan.totalActualRows)
    : formatCompactCount(parsed.plan.totalPlanRows);
  const nodeSub =
    parsed.neverExecutedCount > 0
      ? `${parsed.nodeCount} nodes (${parsed.neverExecutedCount} unused)`
      : `${parsed.nodeCount} nodes`;
  addStat(parsed.isAnalyze ? 'Rows' : 'Est. rows', rowVal, nodeSub);

  const bdBtn = h(
    'button',
    {
      type: 'button',
      className: `pgp-btn pgp-btn-sm ${breakdownExpanded ? 'active' : ''}`,
      'aria-expanded': String(breakdownExpanded),
    },
    'Breakdown'
  );
  bdBtn.addEventListener('click', onToggleBreakdown);

  let themeBtn: HTMLElement | null = null;
  if (showThemeToggle) {
    themeBtn = h(
      'button',
      { type: 'button', className: 'pgp-btn pgp-btn-sm' },
      theme === 'dark' ? 'Light mode' : 'Dark mode'
    );
    themeBtn.addEventListener('click', onToggleTheme);
  }

  return h(
    'div',
    { className: 'pgp-summary' },
    stats,
    h('div', { className: 'pgp-summary-right' }, bdBtn, themeBtn)
  );
}

function renderMetaStrip(parsed: ParsedExplain): HTMLElement | null {
  const items: HTMLElement[] = [];

  if (parsed.queryIdentifier) {
    items.push(h('span', { className: 'pgp-meta-item' }, 'Query ID: ', h('code', null, parsed.queryIdentifier)));
  }
  if (parsed.jit) {
    const jt = parsed.jit.timing?.totalMs;
    items.push(
      h(
        'span',
        { className: 'pgp-meta-item' },
        'JIT: ',
        h('code', null, `${parsed.jit.functions} fn${jt !== undefined ? ` (${formatMs(jt)})` : ''}`)
      )
    );
  }
  if (parsed.serialization) {
    const s = parsed.serialization;
    items.push(
      h(
        'span',
        { className: 'pgp-meta-item' },
        'Serialize: ',
        h('code', null, `${formatKbAsIec(s.outputKb)} ${s.format}${s.timeMs !== undefined ? ` (${formatMs(s.timeMs)})` : ''}`)
      )
    );
  }
  if (parsed.triggers.length > 0) {
    const totalTrigMs = parsed.triggers.reduce((acc, t) => acc + (t.timeMs ?? 0), 0);
    items.push(
      h(
        'span',
        { className: 'pgp-meta-item' },
        'Triggers: ',
        h('code', null, `${parsed.triggers.length} (${formatMs(totalTrigMs)})`)
      )
    );
  }
  if (parsed.settings && Object.keys(parsed.settings).length > 0) {
    const entries = Object.entries(parsed.settings);
    const preview = entries.slice(0, 4).map(([k, v]) => `${k}=${v}`).join(', ');
    const more = entries.length > 4 ? ` +${entries.length - 4}` : '';
    items.push(
      h(
        'span',
        { className: 'pgp-meta-item', title: entries.map(([k, v]) => `${k} = '${v}'`).join('\n') },
        'Settings: ',
        h('code', null, preview + more)
      )
    );
  }

  if (items.length === 0) return null;
  return h('div', { className: 'pgp-meta-strip' }, ...items);
}

function createChevronIcon(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 12 12');
  svg.setAttribute('width', '10');
  svg.setAttribute('height', '10');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.6');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M2.5 4.5 6 8l3.5-3.5');
  svg.appendChild(path);
  return svg;
}

function renderMetricDropdown(
  metricOpts: Array<[MetricMode, string]>,
  activeMetric: MetricMode,
  onSelect: (m: MetricMode, viaKeyboard: boolean) => void,
  setCleanup: (fn: (() => void) | null) => void,
  containerRoot?: HTMLElement
): HTMLElement {
  const currentLabel = metricOpts.find(([mv]) => mv === activeMetric)?.[1] ?? metricOpts[0]?.[1] ?? '';
  let open = false;
  let activeIdx = Math.max(0, metricOpts.findIndex(([mv]) => mv === activeMetric));

  const trigger = h(
    'button',
    {
      type: 'button',
      className: 'pgp-select pgp-dropdown-trigger',
      'aria-haspopup': 'listbox',
      'aria-expanded': 'false',
      'aria-label': 'Metric',
    },
    h('span', { className: 'pgp-dropdown-label' }, currentLabel),
    h('span', { className: 'pgp-dropdown-caret', 'aria-hidden': 'true' }, createChevronIcon())
  );

  const menu = h('div', {
    className: 'pgp-dropdown-menu',
    role: 'listbox',
    'aria-label': 'Metric',
    hidden: true,
  });
  menu.hidden = true;

  const dropdown = h('div', { className: 'pgp-dropdown' }, trigger, menu);

  const isInsideDropdown = (e: Event): boolean => {
    const path = typeof e.composedPath === 'function' ? e.composedPath() : null;
    if (path && path.length > 0) return path.includes(dropdown);
    const t = e.target;
    if (!t) return false;
    if (typeof Node !== 'undefined' && t instanceof Node && typeof dropdown.contains === 'function') {
      return dropdown.contains(t);
    }
    let cur = t as { parentNode?: unknown; parentElement?: unknown } | null;
    while (cur) {
      if (cur === dropdown) return true;
      cur = (cur.parentNode ?? cur.parentElement ?? null) as { parentNode?: unknown; parentElement?: unknown } | null;
    }
    return false;
  };

  const closeMenu = (restoreFocus: boolean) => {
    if (!open) return;
    open = false;
    setCleanup(null);
    trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus) trigger.focus?.({ preventScroll: true });
    menu.hidden = true;
    menu.setAttribute('hidden', '');
  };

  const items: HTMLButtonElement[] = metricOpts.map(([mv, ml], idx) => {
    const selected = mv === activeMetric;
    const item = h(
      'button',
      {
        type: 'button',
        className: 'pgp-dropdown-item',
        role: 'option',
        'aria-selected': String(selected),
        'data-value': mv,
      },
      h('span', null, ml),
      h('span', { className: 'pgp-dropdown-check', 'aria-hidden': 'true' }, selected ? '✓' : null)
    );
    item.addEventListener('click', () => {
      closeMenu(false);
      onSelect(mv, false);
    });
    item.addEventListener('focus', () => {
      activeIdx = idx;
    });
    menu.appendChild(item);
    return item;
  });

  const updateMenuAlignment = () => {
    menu.className = 'pgp-dropdown-menu';
    const triggerRect = trigger.getBoundingClientRect?.();
    const menuRect = menu.getBoundingClientRect?.();
    if (!triggerRect || !menuRect || menuRect.width <= 0) return;
    const rootRect = containerRoot?.getBoundingClientRect?.();
    const viewportRight =
      typeof window !== 'undefined' && typeof window.innerWidth === 'number' && window.innerWidth > 0
        ? window.innerWidth
        : Infinity;
    const containerRight =
      rootRect && rootRect.width > 0 ? Math.min(rootRect.right, viewportRight) : viewportRight;
    if (triggerRect.left + menuRect.width > containerRight) {
      menu.className = 'pgp-dropdown-menu pgp-dropdown-menu-right';
    }
  };

  const openMenu = () => {
    if (open) return;
    open = true;
    activeIdx = Math.max(0, metricOpts.findIndex(([mv]) => mv === activeMetric));
    menu.hidden = false;
    menu.removeAttribute('hidden');
    updateMenuAlignment();
    trigger.setAttribute('aria-expanded', 'true');

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      const onDocOutside = (e: Event) => {
        if (!isInsideDropdown(e)) closeMenu(false);
      };
      const onDocKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault?.();
          e.stopPropagation?.();
          closeMenu(true);
        }
      };
      document.addEventListener('pointerdown', onDocOutside);
      document.addEventListener('click', onDocOutside);
      document.addEventListener('keydown', onDocKeyDown);
      setCleanup(() => {
        document.removeEventListener('pointerdown', onDocOutside);
        document.removeEventListener('click', onDocOutside);
        document.removeEventListener('keydown', onDocKeyDown);
      });
    }

    items[activeIdx]?.focus?.({ preventScroll: true });
  };

  trigger.addEventListener('click', () => {
    if (open) closeMenu(false);
    else openMenu();
  });

  trigger.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault?.();
      if (!open) {
        openMenu();
      } else {
        activeIdx = e.key === 'ArrowDown' ? 0 : items.length - 1;
        items[activeIdx]?.focus?.({ preventScroll: true });
      }
    } else if (e.key === 'Escape' && open) {
      e.preventDefault?.();
      e.stopPropagation?.();
      closeMenu(true);
    } else if (e.key === 'Tab' && open) {
      closeMenu(false);
    }
  });

  menu.addEventListener('keydown', (e) => {
    const targetIdx = items.indexOf(e.target as HTMLButtonElement);
    const cur = targetIdx >= 0 ? targetIdx : activeIdx;
    if (e.key === 'ArrowDown') {
      e.preventDefault?.();
      e.stopPropagation?.();
      activeIdx = (cur + 1) % items.length;
      items[activeIdx]?.focus?.({ preventScroll: true });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault?.();
      e.stopPropagation?.();
      activeIdx = (cur - 1 + items.length) % items.length;
      items[activeIdx]?.focus?.({ preventScroll: true });
    } else if (e.key === 'Home') {
      e.preventDefault?.();
      e.stopPropagation?.();
      activeIdx = 0;
      items[0]?.focus?.({ preventScroll: true });
    } else if (e.key === 'End') {
      e.preventDefault?.();
      e.stopPropagation?.();
      activeIdx = items.length - 1;
      items[activeIdx]?.focus?.({ preventScroll: true });
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault?.();
      e.stopPropagation?.();
      const chosen = metricOpts[cur]?.[0];
      closeMenu(false);
      if (chosen) onSelect(chosen, true);
    } else if (e.key === 'Escape') {
      e.preventDefault?.();
      e.stopPropagation?.();
      closeMenu(true);
    } else if (e.key === 'Tab') {
      if (e.shiftKey) {
        e.preventDefault?.();
        closeMenu(true);
      } else {
        trigger.focus?.({ preventScroll: true });
        closeMenu(false);
      }
    }
  });

  return dropdown;
}

function resolveMetric(parsed: ParsedExplain, pref?: MetricMode | 'auto'): MetricMode {
  if (pref && pref !== 'auto') return pref;
  if (parsed.hasBuffers) return 'buffers';
  if (parsed.hasTiming) return 'exclusiveTime';
  return 'cost';
}

export function renderPlan(
  container: HTMLElement,
  planInput: string | unknown,
  options: RenderOptions = {}
): PlanHandle {
  const useShadow = options.useShadow ?? true;
  let mountPoint: HTMLElement | ShadowRoot;

  if (useShadow && typeof container.attachShadow === 'function') {
    mountPoint = container.shadowRoot ?? container.attachShadow({ mode: 'open' });
  } else {
    mountPoint = container;
  }

  if (options.injectStyles !== false) {
    mountStyles(mountPoint instanceof ShadowRoot ? mountPoint : document, options.styleNonce);
  }

  let comparison = options.compareWith === undefined ? undefined : comparePlans(options.compareWith, planInput);
  let side: ComparisonSide = 'after';
  let panel: ReturnType<typeof renderComparisonPanel> | undefined;
  let { parsed, diagnostics } = comparison?.after.representative ?? analyzePlan(planInput);
  let currentOpts: RenderOptions = { ...options };

  let theme: 'dark' | 'light' = resolveInitialTheme(container, options.theme);
  let explicitTheme = options.theme === 'dark' || options.theme === 'light';
  let view: ViewMode = options.view ?? 'table';
  // Scroll-demand floor: keeps the host scroller from clamping on view/collapse shrinks,
  // and releases pixel-for-pixel as the user scrolls back up (zero permanent void).
  let heldFloor = 0;
  let lastScrollTop = 0;
  let activeMain: HTMLElement | null = null;
  let activeScroller: Element | null = null;
  let activeScrollTarget: EventTarget | null = null;
  let cleanupDropdownListeners: (() => void) | null = null;
  const setDropdownCleanup = (fn: (() => void) | null) => {
    cleanupDropdownListeners?.();
    cleanupDropdownListeners = fn;
  };
  let metric: MetricMode = resolveMetric(parsed, options.metric);
  let selectedId: string | null =
    options.selectedNode && findNode(parsed.plan, options.selectedNode) ? options.selectedNode : null;
  let diagExpanded = options.expandDiagnostics === true;
  let breakdownExpanded = false;
  let hotOnly = false;
  let hideUnused = false;
  let search = '';
  let verboseOutput = true;
  const collapsed = new Set<string>();

  const rootEl = h('div', { className: 'pgp-root', 'data-theme': theme });
  clearNode(mountPoint);
  mountPoint.appendChild(rootEl);

  let themeObserver: MutationObserver | null = null;
  let schemeMedia: MediaQueryList | null = null;
  const syncAutoTheme = () => {
    if (explicitTheme) return;
    const next = resolveInitialTheme(container, 'auto');
    if (next !== theme) {
      theme = next;
      rootEl.setAttribute('data-theme', theme);
      paint();
    }
  };
  if (!explicitTheme && typeof MutationObserver !== 'undefined') {
    themeObserver = new MutationObserver(syncAutoTheme);
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'class'],
    });
    if (document.body) {
      themeObserver.observe(document.body, {
        attributes: true,
        attributeFilter: ['data-theme', 'class'],
      });
    }
  }
  if (!explicitTheme && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    schemeMedia = window.matchMedia('(prefers-color-scheme: light)');
    schemeMedia.addEventListener?.('change', syncAutoTheme);
  }

  const getState = (): PlanState => ({
    view, metric, selectedNodeId: selectedId, ...(comparison ? { comparisonSide: side } : {}),
  });
  const emitState = () => {
    const state = getState();
    currentOpts.onStateChange?.(state);
    if (typeof CustomEvent !== 'undefined' && typeof container.dispatchEvent === 'function') {
      container.dispatchEvent(
        new CustomEvent<PlanState>('pgprism:state', {
          detail: state,
          bubbles: true,
          composed: true,
        })
      );
    }
  };

  const expandAncestors = (n: PlanNode, targetId: string): boolean => {
    if (n.id === targetId) return true;
    for (const c of n.plans) {
      if (expandAncestors(c, targetId)) {
        collapsed.delete(n.id);
        return true;
      }
    }
    return false;
  };

  const selectNode = (id: string | null) => {
    const targetNode = id ? findNode(parsed.plan, id) : null;
    selectedId = targetNode ? targetNode.id : null;
    if (targetNode) {
      if (targetNode.neverExecuted) hideUnused = false;
      expandAncestors(parsed.plan, targetNode.id);
    }
    currentOpts.onSelectNode?.(targetNode);
    emitState();
    paint();
  };

  // The nearest scrolling ancestor, also across a shadow root: a host page may scroll an inner
  // element (the Postgres.ai Console does), not the window.
  const hostScroller = (): Element | null => {
    if (typeof getComputedStyle === 'undefined') return null;
    let el: Element | null = rootEl;
    while (el) {
      const parent: Element | null =
        el.parentElement ?? ((el.getRootNode?.() as ShadowRoot | undefined)?.host ?? null);
      if (!parent) break;
      const oy = getComputedStyle(parent).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && parent.scrollHeight > parent.clientHeight) return parent;
      el = parent;
    }
    return typeof document !== 'undefined' ? document.scrollingElement : null;
  };

  const scrollEventTarget = (scroller: Element): EventTarget =>
    typeof document !== 'undefined' && scroller === document.scrollingElement && typeof window !== 'undefined'
      ? window
      : scroller;

  function detachScrollListener(): void {
    if (activeScrollTarget) {
      activeScrollTarget.removeEventListener?.('scroll', onHostScroll);
      activeScrollTarget = null;
    }
    activeScroller = null;
  }

  function onHostScroll(): void {
    if (!activeScroller || !activeMain) return;
    const st = activeScroller.scrollTop;
    if (st <= 0) {
      heldFloor = 0;
      lastScrollTop = 0;
      activeMain.style.minHeight = '';
      detachScrollListener();
      return;
    }
    if (st < lastScrollTop) {
      heldFloor = Math.max(0, heldFloor - (lastScrollTop - st));
      activeMain.style.minHeight = heldFloor > 0 ? `${Math.ceil(heldFloor)}px` : '';
      if (heldFloor === 0 || (activeMain.offsetHeight || 0) > Math.ceil(heldFloor)) {
        heldFloor = 0;
        activeMain.style.minHeight = '';
        detachScrollListener();
      }
    }
    lastScrollTop = st;
  }

  // Collapse/expand rebuilds the view; keep the clicked row at the same place on screen (#6).
  const toggleCollapseKeepingRow = (id: string) => {
    const rowTop = () => rootEl.querySelector(`[data-node-id="${id}"]`)?.getBoundingClientRect?.().top;
    const scroller = () => rootEl.querySelector('.pgp-main') as HTMLElement | null;
    const before = rowTop();
    const scrollBefore = scroller()?.scrollTop ?? 0;
    const scrollLeftBefore = scroller()?.scrollLeft ?? 0;
    if (collapsed.has(id)) collapsed.delete(id);
    else collapsed.add(id);
    paint();
    const main = scroller();
    if (main) {
      main.scrollTop = scrollBefore;
      main.scrollLeft = scrollLeftBefore;
    }
    // the clicked button was rebuilt: give keyboard focus back to the new one
    (rootEl.querySelector(`[data-node-id="${id}"] .pgp-fold-btn`) as HTMLElement | null)?.focus?.({ preventScroll: true });
    const after = rowTop();
    if (before === undefined || after === undefined) return;
    if (main && after !== before) main.scrollTop += after - before;
    const shift = (rowTop() ?? before) - before;
    if (shift !== 0) hostScroller()?.scrollBy?.(0, shift);
  };

  const jumpToNode = (id: string) => {
    if (view === 'text' || view === 'json') view = 'table';
    const targetNode = findNode(parsed.plan, id);
    if (targetNode?.neverExecuted) hideUnused = false;
    expandAncestors(parsed.plan, id);
    selectedId = targetNode ? targetNode.id : null;
    currentOpts.onSelectNode?.(targetNode);
    emitState();
    paint();
    if (selectedId) {
      const target = rootEl.querySelector(`[data-node-id="${selectedId}"]`);
      // instant: a smooth scroll runs on after the rebuild and reads as the page jumping
      target?.scrollIntoView({ block: 'nearest' });
    }
  };

  const switchPlan = (next: ComparisonSide, id?: string) => {
    if (!comparison) return;
    side = next;
    ({ parsed, diagnostics } = comparison[side].representative);
    metric = resolveMetric(parsed, currentOpts.metric);
    collapsed.clear();
    search = '';
    hotOnly = hideUnused = false;
    if (id) jumpToNode(id);
    else selectNode(null);
    const focus = id ? rootEl.querySelector<HTMLElement>(`[data-node-id="${id}"]`) : null;
    if (focus) focus.tabIndex = -1;
    (focus ?? panel?.root.querySelector<HTMLElement>('[aria-pressed="true"]'))?.focus({ preventScroll: true });
    if (id) {
      const inspector = rootEl.querySelector('.pgp-inspector');
      const top = inspector?.getBoundingClientRect().top;
      if (top !== undefined && (top < 0 || top > window.innerHeight - 160)) {
        inspector?.scrollIntoView({ block: 'start' });
      }
    }
  };

  const paint = () => {
    setDropdownCleanup(null);
    const prevMain = rootEl.querySelector('.pgp-main') as HTMLElement | null;
    const prevMainH = prevMain?.offsetHeight ?? 0;
    const scroller = prevMainH > 0 ? hostScroller() : null;
    const savedScrollTop = scroller ? scroller.scrollTop : 0;
    const slack =
      scroller && savedScrollTop > 0
        ? Math.max(0, scroller.scrollHeight - (savedScrollTop + scroller.clientHeight))
        : Infinity;
    const floor = Number.isFinite(slack) ? Math.max(0, prevMainH - slack) : 0;
    detachScrollListener();
    heldFloor = floor;
    activeMain = null;

    rootEl.setAttribute('data-theme', theme);
    // Keep the comparison controls mounted so the change list retains its scroll position.
    if (comparison && panel?.root.parentNode === rootEl) {
      while (rootEl.lastChild && rootEl.lastChild !== panel.root) rootEl.lastChild.remove();
    } else clearNode(rootEl);

    if (comparison) {
      panel ??= renderComparisonPanel(comparison, switchPlan,
        currentOpts.showCopyForLlm !== false, currentOpts.showDiagnostics !== false);
      panel.activate(side);
      if (panel.root.parentNode !== rootEl) rootEl.appendChild(panel.root);
    }

    if (currentOpts.showHeader !== false) {
      rootEl.appendChild(
        renderSummary(
          parsed,
          theme,
          breakdownExpanded,
          () => {
            breakdownExpanded = !breakdownExpanded;
            paint();
          },
          () => {
            explicitTheme = true;
            theme = theme === 'dark' ? 'light' : 'dark';
            paint();
          },
          currentOpts.showThemeToggle !== false
        )
      );
      const meta = renderMetaStrip(parsed);
      if (meta) rootEl.appendChild(meta);
    }

    if (breakdownExpanded) {
      rootEl.appendChild(renderBreakdownPanel(parsed, jumpToNode));
    }

    if (currentOpts.showDiagnostics !== false) {
      rootEl.appendChild(
        renderDiagnosticsStrip(
          diagnostics,
          diagExpanded,
          () => {
            diagExpanded = !diagExpanded;
            paint();
          },
          jumpToNode
        )
      );
    }

    if (currentOpts.showToolbar !== false) {
      const views: Array<[ViewMode, string]> = [
        ['table', 'Table'],
        ['tree', 'Tree'],
        ['flame', 'Flame'],
        ['text', 'Text'],
        ['json', 'JSON'],
      ];
      const viewBtns = h(
        'div',
        { className: 'pgp-btn-group', role: 'tablist' },
        ...views.map(([mode, label]) => {
          const btn = h(
            'button',
            {
              type: 'button',
              role: 'tab',
              'aria-selected': String(view === mode),
              className: `pgp-btn ${view === mode ? 'active' : ''}`,
            },
            label
          );
          btn.addEventListener('click', () => {
            view = mode;
            emitState();
            paint();
          });
          return btn;
        })
      );

      const rightTools = h('div', { className: 'pgp-btn-group' });

      if (view === 'table' || view === 'tree' || view === 'flame') {
        const metricOpts: Array<[MetricMode, string]> = [
          ['exclusiveTime', view === 'flame' ? 'Time' : 'Exclusive time'],
          ['inclusiveTime', 'Inclusive time'],
          ['buffers', 'Buffers (all)'],
          ['diskReads', 'Disk reads'],
          ['ioTime', 'I/O time'],
          ['rows', 'Rows'],
          ['cost', 'Cost'],
        ];
        if (view === 'flame') {
          const flameQuick: Array<[MetricMode, string]> = [
            ['exclusiveTime', 'Time'],
            ['buffers', 'Buffers'],
            ['diskReads', 'Disk reads'],
            ['ioTime', 'I/O time'],
            ['rows', 'Rows'],
            ['cost', 'Cost'],
          ];
          const grp = h('div', { className: 'pgp-btn-group', role: 'group', 'aria-label': 'Flame metric' });
          for (const [mv, ml] of flameQuick) {
            const active = mv === metric || (mv === 'exclusiveTime' && metric === 'inclusiveTime');
            const b = h('button', { type: 'button', className: `pgp-btn pgp-btn-sm ${active ? 'active' : ''}` }, ml);
            b.addEventListener('click', () => {
              currentOpts.metric = metric = mv;
              emitState();
              paint();
            });
            grp.appendChild(b);
          }
          rightTools.appendChild(grp);
        } else {
          rightTools.appendChild(
            renderMetricDropdown(
              metricOpts,
              metric,
              (nextMetric, viaKeyboard) => {
                currentOpts.metric = metric = nextMetric;
                emitState();
                paint();
                if (viaKeyboard) {
                  (rootEl.querySelector('.pgp-dropdown-trigger') as HTMLElement | null)?.focus?.({
                    preventScroll: true,
                  });
                }
              },
              setDropdownCleanup,
              rootEl
            )
          );
        }

        const hotBtn = h(
          'button',
          { type: 'button', className: `pgp-btn ${hotOnly ? 'active' : ''}` },
          'Hot path'
        );
        hotBtn.addEventListener('click', () => {
          hotOnly = !hotOnly;
          paint();
        });
        rightTools.appendChild(hotBtn);

        if (parsed.neverExecutedCount > 0) {
          const unusedBtn = h(
            'button',
            { type: 'button', className: `pgp-btn ${hideUnused ? 'active' : ''}` },
            hideUnused
              ? `Show unused (${parsed.neverExecutedCount})`
              : `Hide unused (${parsed.neverExecutedCount})`
          );
          unusedBtn.addEventListener('click', () => {
            hideUnused = !hideUnused;
            paint();
          });
          rightTools.appendChild(unusedBtn);
        }

        if (view === 'table' || view === 'tree') {
          const foldAllBtn = h(
            'button',
            { type: 'button', className: 'pgp-btn' },
            collapsed.size > 0 ? 'Expand all' : 'Collapse all'
          );
          foldAllBtn.addEventListener('click', () => {
            if (collapsed.size > 0) {
              collapsed.clear();
            } else {
              collectParentIds(parsed.plan, collapsed);
              collapsed.delete(parsed.plan.id);
            }
            paint();
          });
          rightTools.appendChild(foldAllBtn);
        }

        const searchInput = h('input', {
          type: 'search',
          className: 'pgp-input',
          placeholder: 'Filter nodes...',
          value: search,
          'aria-label': 'Filter nodes',
        });
        searchInput.addEventListener('input', () => {
          search = searchInput.value;
          const pos = searchInput.selectionStart ?? search.length;
          paint();
          const re = rootEl.querySelector('.pgp-input') as HTMLInputElement | null;
          if (re) {
            re.focus({ preventScroll: true });
            re.setSelectionRange(pos, pos);
          }
        });
        rightTools.appendChild(searchInput);
      }

      if (currentOpts.showCopyForLlm !== false) {
        if (view === 'table' || view === 'tree' || view === 'flame') {
          rightTools.appendChild(h('span', { className: 'pgp-sep', 'aria-hidden': 'true' }));
        }
        rightTools.appendChild(
          makeCopyButton('Copy for LLM', () => formatForLLM(parsed), 'Copy Markdown summary for coding agents')
        );
      }

      rootEl.appendChild(
        h('div', { className: 'pgp-toolbar' }, viewBtns, rightTools.childNodes.length > 0 ? rightTools : null)
      );
    }

    const selectedNode = findNode(parsed.plan, selectedId);
    const showInsp = Boolean(selectedNode) && view !== 'text' && view !== 'json';
    const workspace = h('div', { className: `pgp-workspace ${showInsp ? 'with-insp' : ''}` });
    const mainStyle: Record<string, string> = {};
    if (currentOpts.maxHeight) mainStyle.maxHeight = currentOpts.maxHeight;
    if (floor > 0) mainStyle.minHeight = `${Math.ceil(floor)}px`;
    const main = h('div', {
      className: 'pgp-main',
      style: Object.keys(mainStyle).length > 0 ? mainStyle : undefined,
    });

    if (view === 'table') {
      main.appendChild(
        renderTableView(parsed, {
          selectedId,
          collapsed,
          metric,
          search,
          hotOnly,
          hideUnused,
          onSelect: (id) => selectNode(id === selectedId ? null : id),
          onToggleCollapse: toggleCollapseKeepingRow,
        })
      );
    } else if (view === 'tree') {
      main.appendChild(
        renderTreeView(parsed, {
          selectedId,
          collapsed,
          metric,
          search,
          hotOnly,
          hideUnused,
          onSelect: (id) => selectNode(id === selectedId ? null : id),
          onToggleCollapse: toggleCollapseKeepingRow,
        })
      );
    } else if (view === 'flame') {
      main.appendChild(
        renderFlameView(parsed, {
          selectedId,
          metric,
          search,
          hotOnly,
          hideUnused,
          onSelect: (id) => selectNode(id === selectedId ? null : id),
        })
      );
    } else {
      main.appendChild(
        renderCodeView(parsed, view, verboseOutput, () => {
          verboseOutput = !verboseOutput;
          paint();
        })
      );
    }

    workspace.appendChild(main);
    if (showInsp && selectedNode) {
      workspace.appendChild(
        renderInspector(parsed, selectedNode, () => selectNode(null), jumpToNode, diagnostics)
      );
    }
    rootEl.appendChild(workspace);
    activeMain = main;
    if (scroller && savedScrollTop > 0 && scroller.scrollTop < savedScrollTop) {
      scroller.scrollTop = savedScrollTop;
    }
    if (floor > 0 && scroller) {
      if ((main.offsetHeight || 0) > Math.ceil(floor)) {
        heldFloor = 0;
        main.style.minHeight = '';
      } else {
        lastScrollTop = scroller.scrollTop;
        activeScroller = scroller;
        activeScrollTarget = scrollEventTarget(scroller);
        activeScrollTarget.addEventListener?.('scroll', onHostScroll, { passive: true });
      }
    }
  };

  paint();
  if (selectedId) {
    const initialTarget = rootEl.querySelector(`[data-node-id="${selectedId}"]`);
    initialTarget?.scrollIntoView?.({ block: 'nearest' });
  }

  return {
    get parsed() {
      return parsed;
    },
    update(nextPlan: string | unknown, nextOptions?: RenderOptions) {
      const { compareWith } = { ...currentOpts, ...nextOptions };
      const next = compareWith === undefined ? undefined : comparePlans(compareWith, nextPlan);
      ({ parsed, diagnostics } = next?.after.representative ?? analyzePlan(nextPlan));
      comparison = next;
      panel = undefined;
      side = 'after';
      if (nextOptions) {
        currentOpts = { ...currentOpts, ...nextOptions };
        if (nextOptions.view) view = nextOptions.view;
        if (nextOptions.theme === 'dark' || nextOptions.theme === 'light') {
          explicitTheme = true;
          theme = nextOptions.theme;
        }
      }
      metric = resolveMetric(parsed, nextOptions?.metric ?? currentOpts.metric);
      collapsed.clear();
      const nextSel = nextOptions?.selectedNode ?? null;
      selectedId = nextSel && findNode(parsed.plan, nextSel) ? nextSel : null;
      diagExpanded = currentOpts.expandDiagnostics === true;
      breakdownExpanded = false;
      hideUnused = false;
      paint();
      if (selectedId) {
        const target = rootEl.querySelector(`[data-node-id="${selectedId}"]`);
        target?.scrollIntoView?.({ block: 'nearest' });
      }
    },
    selectNode,
    setView(v: ViewMode) {
      view = v;
      emitState();
      paint();
    },
    setMetric(m: MetricMode | 'auto') {
      currentOpts.metric = m;
      metric = resolveMetric(parsed, m);
      emitState();
      paint();
    },
    setTheme(t: 'dark' | 'light') {
      explicitTheme = true;
      theme = t;
      paint();
    },
    getState,
    destroy() {
      setDropdownCleanup(null);
      detachScrollListener();
      activeMain = null;
      heldFloor = 0;
      themeObserver?.disconnect();
      schemeMedia?.removeEventListener?.('change', syncAutoTheme);
      clearNode(mountPoint);
    },
  };
}
