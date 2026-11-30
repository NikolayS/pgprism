import type { ParsedExplain } from '../types';
import { formatBlocks, formatCompactCount, formatMs } from '../units';
import { h } from './dom';

interface BreakdownRow {
  label: string;
  nodeCount: number;
  exclusiveTimeMs: number;
  pctTime: number;
  exclusiveBufferBlocks: number;
  sharedHit: number;
  sharedRead: number;
  hottestNodeId: string;
  tip: string;
}

export function formatBreakableLabel(text: string): Array<Node | string> {
  const parts = text.split(/([._])/);
  const out: Array<Node | string> = [];
  let sawText = false;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    if (!part) continue;
    out.push(part);
    if (part === '.' || part === '_') {
      if (!sawText) continue;
      let nextNonEmpty = '';
      let hasFollowingText = false;
      for (let j = i + 1; j < parts.length; j++) {
        const p = parts[j]!;
        if (!p) continue;
        if (!nextNonEmpty) nextNonEmpty = p;
        if (p !== '.' && p !== '_') {
          hasFollowingText = true;
          break;
        }
      }
      if (hasFollowingText && (part === '.' ? nextNonEmpty !== '.' : nextNonEmpty !== '.' && nextNonEmpty !== '_')) {
        out.push(h('wbr'));
        sawText = false;
      }
    } else {
      sawText = true;
    }
  }
  return out;
}

function buildSection(
  title: string,
  colHeader: string,
  countHeader: string,
  parsed: ParsedExplain,
  rows: BreakdownRow[],
  onJumpNode: (id: string) => void
): HTMLElement {
  const tbody = h(
    'tbody',
    null,
    ...rows.map((r) => {
      const hitDenom = r.sharedHit + r.sharedRead;
      const hitTxt = hitDenom > 0 ? `${((r.sharedHit / hitDenom) * 100).toFixed(1)}%` : '—';
      const bufTxt =
        r.exclusiveBufferBlocks > 0
          ? `${formatBlocks(r.exclusiveBufferBlocks)} (${hitTxt})`
          : parsed.hasBuffers
            ? '0 B'
            : '—';
      const tr = h(
        'tr',
        { title: r.tip },
        h('td', null, h('span', { className: 'pgp-node-title' }, ...formatBreakableLabel(r.label))),
        h('td', { className: 'num' }, formatCompactCount(r.nodeCount)),
        h('td', { className: 'num' }, parsed.hasTiming ? `${formatMs(r.exclusiveTimeMs)} · ${r.pctTime.toFixed(0)}%` : '—'),
        h('td', { className: 'num' }, bufTxt)
      );
      tr.addEventListener('click', () => onJumpNode(r.hottestNodeId));
      return tr;
    })
  );

  return h(
    'div',
    { className: 'pgp-bd-col' },
    h('div', { className: 'pgp-bd-title' }, title),
    h(
      'div',
      { className: 'pgp-bd-table-wrap' },
      h(
        'table',
        { className: 'pgp-bd-table' },
        h(
          'thead',
          null,
          h(
            'tr',
            null,
            h('th', null, colHeader),
            h('th', { className: 'num' }, countHeader),
            h('th', { className: 'num' }, 'Excl. time'),
            h('th', { className: 'num' }, 'Buffers (hit %)')
          )
        ),
        tbody
      )
    )
  );
}

export function renderBreakdownPanel(
  parsed: ParsedExplain,
  onJumpNode: (id: string) => void
): HTMLElement {
  const grid = h('div', { className: 'pgp-bd-grid' });

  if (parsed.byRelation.length > 0) {
    grid.appendChild(
      buildSection(
        'By relation / index',
        'Object',
        'Nodes',
        parsed,
        parsed.byRelation.map((r) => ({ ...r, label: r.name, tip: `Jump to hottest node on ${r.name}` })),
        onJumpNode
      )
    );
  }
  if (parsed.byNodeType.length > 0) {
    grid.appendChild(
      buildSection(
        'By node type',
        'Operator',
        'Count',
        parsed,
        parsed.byNodeType.map((t) => ({ ...t, label: t.nodeType, tip: `Jump to hottest ${t.nodeType}` })),
        onJumpNode
      )
    );
  }

  return h('div', { className: 'pgp-breakdown' }, grid);
}
