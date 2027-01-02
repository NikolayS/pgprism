import {
  formatChange, formatComparisonForLLM, formatMetric, formatRange,
  type ComparisonSide, type PlanComparison,
} from '../compare';
import { h, makeCopyButton } from './dom';
import { nodeQualPreview } from './metrics';

export function renderComparisonPanel(
  c: PlanComparison,
  select: (side: ComparisonSide, id?: string) => void,
  showCopy: boolean,
  showDiagnostics: boolean
) {
  const header = h('div', { className: 'pgp-compare-head' }, h('strong', null, 'Plan comparison'));
  if (showCopy) header.appendChild(makeCopyButton('Copy comparison for LLM', () => formatComparisonForLLM(c)));
  const root = h('section', { className: 'pgp-compare', 'aria-label': 'Plan comparison' },
    header, h('div', { className: 'pgp-compare-note' }, c.summary));
  for (const text of c.warnings) root.appendChild(h('div', { className: 'pgp-compare-warning' }, text));

  const body = h('tbody');
  for (const m of c.metrics) {
    const uncertain = m.unit === 'ms' && c.timing !== 'lower' && c.timing !== 'higher';
    const trend = uncertain || m.unit === 'cost' || m.unit === 'rows' || m.unit === 'percent' || m.before === undefined || m.after === undefined || m.before === m.after
      ? '' : m.after < m.before ? 'down' : 'up';
    body.appendChild(h('tr', null, h('th', { scope: 'row' }, m.label),
      h('td', null, formatMetric(m, 'before')), h('td', null, formatMetric(m, 'after')),
      h('td', { className: trend }, formatChange(m))));
  }
  const head = h('tr', null, ...['Metric', 'Before', 'After', 'Change'].map(t => h('th', { scope: 'col' }, t)));
  root.appendChild(h('div', { className: 'pgp-compare-scroll' },
    h('table', null, h('thead', null, head), body)));
  root.appendChild(h('div', { className: 'pgp-compare-note' },
    `Before: ${formatRange(c.before)}. After: ${formatRange(c.after)}.` +
    (c.before.count + c.after.count > 2 ? ' Counters and nodes show one representative run per side.' : '')));

  function link(side: ComparisonSide, id: string, text: string) {
    const btn = h('button', { type: 'button', className: 'pgp-btn pgp-btn-sm',
      'aria-label': `Open ${side} node ${id}: ${text}` }, text);
    btn.addEventListener('click', () => select(side, id));
    return btn;
  }
  showDiagnostics = showDiagnostics && c.comparable;
  const details = h('details', null, h('summary', null,
    `Plan changes (${c.changes.length})` +
    (showDiagnostics ? ` · Still present (${c.persistent.length}) · After only (${c.introduced.length}) · Before only (${c.resolved.length})` : '')));
  const list = h('div', { className: 'pgp-change-list' });
  if (showDiagnostics) {
    function finding(side: ComparisonSide, d: PlanComparison['introduced'][number]) {
      return link(side, d.nodeId, `${d.title} · ${d.nodeTitle}`);
    }
    for (const { before, after } of c.persistent) {
      list.appendChild(h('div', { className: 'pgp-persistent' },
        h('span', null, 'Still present'), finding('before', before), h('span', { className: 'pgp-arrow' }, '→'), finding('after', after)));
    }
    for (const d of c.introduced) list.appendChild(h('div', null, 'After only · ', finding('after', d)));
    for (const d of c.resolved) list.appendChild(h('div', null, 'Before only · ', finding('before', d)));
  }
  for (const { before, after, reason, conditions } of c.changes) {
    const row = h('div', { className: 'pgp-change' },
      before ? link('before', before.id, before.displayTitle) : h('span', null, 'Added'),
      reason === 'conditions' ? 'Conditions' : reason === 'moved' ? 'Moved' : reason === 'access' ? 'Access' : '→', after ? link('after', after.id, after.displayTitle) : h('span', null, 'Removed'));
    for (const change of conditions ?? []) {
      const value = (side: ComparisonSide) => h('div', null,
        h('span', null, side === 'before' ? 'Before' : 'After'),
        h('code', null, change[side] ?? '—'));
      row.appendChild(h('div', { className: 'pgp-condition' },
        h('strong', null, change.label), value('before'), value('after')));
    }
    list.appendChild(row);
  }
  const unpaired = c.ambiguous.before.length + c.ambiguous.after.length;
  if (list.childElementCount) {
    details.appendChild(list);
    root.appendChild(details);
  } else if (c.structureComparable && !unpaired) root.appendChild(h('div', { className: 'pgp-compare-note' }, 'No structural changes detected.'));

  if (unpaired) {
    const nodes = h('div', { className: 'pgp-unpaired' + (unpaired > 12 ? ' pgp-long-list' : '') });
    for (const side of ['before', 'after'] as const) {
      const column = h('div', { className: 'pgp-match-links' },
        h('strong', null, side === 'before' ? 'Before' : 'After'));
      for (const node of c.ambiguous[side]) {
        // Selection expands the tree. Use its one-based row number.
        const row = Number(node.id.slice(1)) + 1;
        const btn = link(side, node.id, `#${row} · ${node.displayTitle}`);
        const preview = nodeQualPreview(node);
        if (preview) btn.appendChild(h('code', null, preview));
        btn.setAttribute('aria-label', `Open ${side} row ${row}, ${node.displayTitle}${preview ? ', ' + preview : ''}`);
        column.appendChild(btn);
      }
      nodes.appendChild(column);
    }
    root.appendChild(h('details', null, h('summary', null, `Unpaired nodes (${unpaired})`), nodes));
  }

  const measured = c.matches.filter(match => match.metrics.length);
  if (measured.length) {
    const nodes = h('div', { className: 'pgp-matches' });
    if (measured.some(m => m.metrics.length > 3)) nodes.style.setProperty('--pgp-metric-columns', '4');
    const performance = h('details', { className: 'pgp-performance' },
      h('summary', null, `Node performance (${measured.length} matched)`),
      h('div', { className: 'pgp-compare-note' },
        'Before → after. Time and buffer visits include children. Rows include all loops. ' +
        'A dash means unavailable, including rounded zeros across multiple loops.'),
      nodes);
    // Avoid rendering hundreds of controls for large plans until requested.
    performance.addEventListener('toggle', () => {
      if (!performance.open || nodes.childElementCount) return;
      for (const { before, after, metrics } of measured) {
        const pair = h('div', { className: 'pgp-match' },
          h('div', { className: 'pgp-match-links' },
            link('before', before.id, `Before · ${before.displayTitle}`),
            link('after', after.id, `After · ${after.displayTitle}`)));
        for (const m of metrics) {
          pair.appendChild(h('div', { className: 'pgp-node-metric' },
            h('span', null, m.label),
            h('span', null, `${formatMetric(m, 'before')} → ${formatMetric(m, 'after')}`),
            h('strong', null, formatChange(m))));
        }
        nodes.appendChild(pair);
      }
    });
    root.appendChild(performance);
  }

  const controls = h('div', { className: 'pgp-compare-head', role: 'group', 'aria-label': 'Plan to inspect' },
    h('strong', null, 'Inspect plan'));
  const buttons = (['before', 'after'] as const).map(side => {
    const btn = h('button', { type: 'button' }, side === 'before' ? 'Before' : 'After');
    btn.addEventListener('click', () => select(side));
    controls.appendChild(btn);
    return { btn, side };
  });
  root.appendChild(controls);
  return {
    root,
    activate(active: ComparisonSide) {
      for (const { btn, side } of buttons) {
        btn.className = 'pgp-btn' + (active === side ? ' active' : '');
        btn.setAttribute('aria-pressed', String(active === side));
      }
    },
  };
}
