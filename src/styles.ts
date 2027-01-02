export const PGPRISM_CSS = `
:host {
  display: block;
}
.pgp-root {
  --pgp-bg: #0b0e14;
  --pgp-surface: #11151d;
  --pgp-surface-2: #181e29;
  --pgp-ink: #f4f6f9;
  --pgp-ink-soft: #cbd5e1;
  --pgp-ink-faint: #8e9aaf;
  --pgp-line: #222938;
  --pgp-line-strong: #333d52;
  --pgp-accent: #ff7a33;
  --pgp-blue: #60a5fa;
  --pgp-ok: #34d399;
  --pgp-warn: #fbbf24;
  --pgp-danger: #f87171;
  --pgp-heat-1: rgba(251, 191, 36, 0.10);
  --pgp-heat-2: rgba(255, 122, 51, 0.16);
  --pgp-heat-3: rgba(248, 113, 113, 0.22);
  --pgp-sel: rgba(255, 122, 51, 0.10);
  --pgp-sans: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif;
  --pgp-mono: ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, monospace;
  --pgp-radius: 4px;
  font-family: var(--pgp-sans);
  font-size: 13px;
  line-height: 1.45;
  color: var(--pgp-ink);
  background: var(--pgp-bg);
  border: 1px solid var(--pgp-line);
  border-radius: var(--pgp-radius);
  overflow: visible;
  overflow-anchor: none;
  container-type: inline-size;
  -webkit-font-smoothing: antialiased;
}
.pgp-root > :first-child {
  border-top-left-radius: 3px;
  border-top-right-radius: 3px;
}
.pgp-root > :last-child {
  border-bottom-left-radius: 3px;
  border-bottom-right-radius: 3px;
}
.pgp-root[data-theme="light"] {
  --pgp-bg: #ffffff;
  --pgp-surface: #f8fafc;
  --pgp-surface-2: #f1f5f9;
  --pgp-ink: #0f172a;
  --pgp-ink-soft: #334155;
  --pgp-ink-faint: #64748b;
  --pgp-line: #e2e8f0;
  --pgp-line-strong: #cbd5e1;
  --pgp-accent: #ea580c;
  --pgp-blue: #1d4ed8;
  --pgp-ok: #047857;
  --pgp-warn: #b45309;
  --pgp-danger: #b91c1c;
  --pgp-heat-1: rgba(180, 83, 9, 0.08);
  --pgp-heat-2: rgba(234, 88, 12, 0.12);
  --pgp-heat-3: rgba(185, 28, 28, 0.16);
  --pgp-sel: rgba(234, 88, 12, 0.08);
}
.pgp-root *, .pgp-root *::before, .pgp-root *::after {
  box-sizing: border-box;
}
.pgp-root :focus-visible {
  outline: 1px solid var(--pgp-accent);
  outline-offset: 1px;
}
.pgp-mono {
  font-family: var(--pgp-mono);
  font-variant-numeric: tabular-nums;
}
.pgp-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 18px;
  padding: 12px 16px;
  background: var(--pgp-surface);
  border-bottom: 1px solid var(--pgp-line);
}
.pgp-stats {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 10px 24px;
}
.pgp-stat {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.pgp-stat-lbl {
  font-size: 11px;
  color: var(--pgp-ink-faint);
  font-weight: 500;
}
.pgp-stat-val {
  font-family: var(--pgp-mono);
  font-variant-numeric: tabular-nums;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--pgp-ink);
}
.pgp-stat-sub {
  font-size: 11px;
  color: var(--pgp-ink-faint);
  font-weight: 400;
  margin-left: 5px;
}
.pgp-summary-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.pgp-meta-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 16px;
  padding: 6px 16px;
  border-bottom: 1px solid var(--pgp-line);
  font-size: 11.5px;
  color: var(--pgp-ink-soft);
  background: var(--pgp-bg);
}
.pgp-meta-item code {
  font-family: var(--pgp-mono);
  font-size: 11px;
  background: var(--pgp-surface-2);
  padding: 1px 5px;
  border-radius: 3px;
  color: var(--pgp-ink);
}
.pgp-compare {
  padding: 12px 16px 0;
  background: var(--pgp-surface);
  border-bottom: 1px solid var(--pgp-line-strong);
}
.pgp-compare-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 4px 0 10px;
}
.pgp-compare-head strong { margin-right: auto; font-size: 14px; }
.pgp-compare-note { font-size: 12px; color: var(--pgp-ink-soft); margin-bottom: 8px; }
.pgp-compare-warning { color: var(--pgp-warn); font-weight: 600; }
.pgp-compare-scroll { overflow-x: auto; margin: 6px 0 10px; }
.pgp-compare table {
  border-collapse: collapse;
  width: 100%;
  white-space: nowrap;
  font-size: 12px;
}
.pgp-compare th, .pgp-compare td {
  padding: 5px 8px;
  border-bottom: 1px solid var(--pgp-line);
  text-align: right;
}
.pgp-compare td { font-family: var(--pgp-mono); }
.pgp-compare th { font-weight: 500; color: var(--pgp-ink-soft); }
.pgp-compare th:first-child { text-align: left; padding-left: 0; }
.pgp-compare thead th { font-weight: 600; }
.pgp-compare td.down { color: var(--pgp-ok); }
.pgp-compare td.up { color: var(--pgp-danger); }
.pgp-compare details { margin-bottom: 8px; }
.pgp-compare summary { color: var(--pgp-blue); cursor: pointer; font-weight: 500; }
.pgp-change-list { max-height: 360px; overflow: auto; padding: 6px 0; }
.pgp-change-list > div { padding: 3px 0; }
.pgp-persistent { display: flex; gap: 6px; align-items: center; }
.pgp-persistent > span { flex-shrink: 0; }
@container (max-width: 600px) {
  .pgp-persistent { align-items: stretch; flex-direction: column; }
  .pgp-persistent .pgp-arrow { display: none; }
  .pgp-persistent button::before { content: 'Before · '; font-weight: 600; }
  .pgp-persistent button:last-child::before { content: 'After · '; }
}
.pgp-change { display: grid; grid-template-columns: 1fr auto 1fr; gap: 8px; align-items: center; }
.pgp-condition {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px 16px;
  padding: 8px;
  background: var(--pgp-bg);
  font-size: 12px;
  overflow-wrap: anywhere;
}
.pgp-condition strong { grid-column: 1 / -1; }
.pgp-condition code { font-family: var(--pgp-mono); white-space: pre-wrap; }
.pgp-condition span, .pgp-node-metric span:first-child {
  display: block;
  color: var(--pgp-ink-soft);
  font-family: var(--pgp-sans);
}
.pgp-performance summary { margin-bottom: 8px; }
.pgp-matches { max-height: 360px; overflow: auto; }
.pgp-match {
  display: grid;
  grid-template-columns: minmax(0, 2fr) repeat(var(--pgp-metric-columns, 3), minmax(0, 1fr));
  align-items: center;
  border-top: 1px solid var(--pgp-line);
  gap: 8px;
  padding: 8px 0;
  overflow-wrap: anywhere;
}
.pgp-match-links { display: grid; gap: 4px; }
.pgp-unpaired {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr));
  gap: 12px;
  align-items: start;
  padding: 6px 0;
}
.pgp-unpaired code {
  display: block;
  font: 12px/1.5 var(--pgp-mono);
  color: var(--pgp-ink);
  white-space: pre-wrap;
}
.pgp-long-list { max-height: 65vh; overflow: auto; }
.pgp-node-metric { font: 12px/1.55 var(--pgp-mono); text-align: right; }
.pgp-node-metric strong { display: block; }
@container (max-width: 840px) {
  .pgp-match { grid-template-columns: 1fr; }
  .pgp-node-metric { display: flex; gap: 8px; flex-wrap: wrap; }
  .pgp-node-metric span:first-child { margin-right: auto; }
}
@container (max-width: 600px) {
  .pgp-condition { grid-template-columns: 1fr; }
}
.pgp-compare .pgp-match-links button,
.pgp-compare .pgp-change-list button {
  min-width: 0;
  max-width: 100%;
  white-space: normal;
  overflow-wrap: anywhere;
  text-align: left;
}
@container (max-width: 480px) {
  .pgp-compare .pgp-btn, .pgp-compare summary { min-height: 44px; }
  .pgp-compare { padding: 8px 8px 0; }
  .pgp-compare table { font-size: 11px; }
  .pgp-compare th, .pgp-compare td { padding: 5px 3px; }
  .pgp-compare th:first-child { white-space: normal; }
}
.pgp-diag {
  border-bottom: 1px solid var(--pgp-line);
  background: var(--pgp-bg);
}
.pgp-diag-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 16px;
  cursor: pointer;
  user-select: none;
  font-size: 12px;
  color: var(--pgp-ink-soft);
  transition: background-color 80ms ease;
}
.pgp-diag-head:hover {
  background: var(--pgp-surface);
}
.pgp-diag-summary {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-weight: 500;
  min-width: 0;
}
.pgp-diag-preview {
  color: var(--pgp-ink-faint);
  font-weight: 400;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 480px;
}
.pgp-diag-row .pgp-btn {
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
  flex-shrink: 0;
}
.pgp-diag-list {
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--pgp-line);
}
.pgp-diag-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--pgp-line);
  font-size: 12px;
}
.pgp-diag-row:last-child {
  border-bottom: 0;
}
.pgp-diag-row:hover {
  background: var(--pgp-surface);
}
.pgp-diag-main {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
  flex: 1;
}
.pgp-diag-txt {
  min-width: 0;
}
.pgp-diag-title {
  font-weight: 600;
  color: var(--pgp-ink);
}
.pgp-diag-detail {
  color: var(--pgp-ink-faint);
  margin-left: 6px;
}
.pgp-sev {
  display: inline-block;
  font-size: 10.5px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 3px;
  border: 1px solid var(--pgp-line-strong);
  white-space: nowrap;
  flex-shrink: 0;
}
.pgp-sev-high {
  color: var(--pgp-danger);
  border-color: var(--pgp-danger);
}
.pgp-sev-med {
  color: var(--pgp-warn);
  border-color: var(--pgp-warn);
}
.pgp-sev-low {
  color: var(--pgp-blue);
  border-color: var(--pgp-blue);
}
.pgp-btn {
  appearance: none;
  background: transparent;
  border: 1px solid var(--pgp-line-strong);
  color: var(--pgp-ink-soft);
  font-family: var(--pgp-sans);
  font-size: 12px;
  font-weight: 500;
  padding: 4px 10px;
  border-radius: 3px;
  cursor: pointer;
  line-height: 1.25;
  white-space: nowrap;
  transition: background-color 80ms ease, border-color 80ms ease, color 80ms ease;
}
.pgp-btn:hover {
  color: var(--pgp-ink);
  border-color: var(--pgp-ink-soft);
}
.pgp-btn.active {
  background: var(--pgp-ink);
  color: var(--pgp-bg);
  border-color: var(--pgp-ink);
}
.pgp-btn-sm {
  font-size: 11px;
  padding: 2px 7px;
}
.pgp-btn-action {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border-color: rgba(255, 122, 51, 0.45);
  background: rgba(255, 122, 51, 0.08);
  color: var(--pgp-ink);
}
.pgp-btn-action:hover {
  border-color: var(--pgp-accent);
  background: rgba(255, 122, 51, 0.15);
}
.pgp-root[data-theme="light"] .pgp-btn-action {
  border-color: rgba(234, 88, 12, 0.45);
  background: rgba(234, 88, 12, 0.06);
}
.pgp-root[data-theme="light"] .pgp-btn-action:hover {
  border-color: var(--pgp-accent);
  background: rgba(234, 88, 12, 0.12);
}
.pgp-manual-copy {
  width: min(34rem, 94vw);
  max-height: 90vh;
  padding: 16px;
  border: 1px solid var(--pgp-line-strong);
  border-radius: var(--pgp-radius);
  background: var(--pgp-surface);
  color: var(--pgp-ink);
  font: 14px/1.45 var(--pgp-sans);
}
.pgp-manual-copy::backdrop { background: rgb(0 0 0 / 55%); }
.pgp-manual-copy strong { font-size: 16px; }
.pgp-manual-copy p { color: var(--pgp-ink-soft); margin: 6px 0 12px; }
.pgp-manual-copy textarea {
  display: block;
  width: 100%;
  height: min(15rem, 36vh);
  margin-bottom: 12px;
  padding: 8px;
  resize: vertical;
  background: var(--pgp-bg);
  color: var(--pgp-ink);
  border: 1px solid var(--pgp-line-strong);
  font: 16px/1.4 var(--pgp-mono);
  user-select: text;
  -webkit-user-select: text;
}
.pgp-manual-copy .pgp-btn { min-height: 44px; font-size: 14px; }
.pgp-sep {
  display: inline-block;
  width: 1px;
  height: 18px;
  background: var(--pgp-line-strong);
  margin: 0 3px;
}
.pgp-toolbar {
  position: relative;
  z-index: 20;
  overflow: visible;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 16px;
  background: var(--pgp-bg);
  border-bottom: 1px solid var(--pgp-line);
}
.pgp-btn-group {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}
.pgp-select, .pgp-input {
  background: var(--pgp-surface);
  border: 1px solid var(--pgp-line-strong);
  color: var(--pgp-ink);
  font-family: var(--pgp-sans);
  font-size: 12px;
  padding: 4px 8px;
  border-radius: 3px;
  outline: none;
}
.pgp-input {
  min-width: 155px;
}
.pgp-input:focus, .pgp-select:focus {
  border-color: var(--pgp-accent);
}
.pgp-dropdown {
  position: relative;
  display: inline-block;
}
.pgp-dropdown-trigger {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  line-height: 1.25;
  cursor: pointer;
  white-space: nowrap;
  transition: border-color 80ms ease;
}
.pgp-dropdown-trigger:hover {
  border-color: var(--pgp-ink-soft);
}
.pgp-dropdown-trigger[aria-expanded="true"] {
  border-color: var(--pgp-accent);
}
.pgp-dropdown-caret {
  display: inline-flex;
  align-items: center;
  color: var(--pgp-ink-faint);
  flex-shrink: 0;
  transition: transform 100ms ease;
}
.pgp-dropdown-trigger[aria-expanded="true"] .pgp-dropdown-caret {
  transform: rotate(180deg);
}
.pgp-dropdown-menu {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  z-index: 40;
  min-width: 100%;
  width: max-content;
  padding: 4px;
  border-radius: var(--pgp-radius);
  background: var(--pgp-surface);
  border: 1px solid var(--pgp-line-strong);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.48);
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.pgp-dropdown-menu[hidden] {
  display: none;
}
.pgp-dropdown-menu.pgp-dropdown-menu-right {
  left: auto;
  right: 0;
}
.pgp-root[data-theme="light"] .pgp-dropdown-menu {
  background: var(--pgp-bg);
  box-shadow: 0 6px 18px rgba(15, 23, 42, 0.12);
}
.pgp-dropdown-item {
  appearance: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  padding: 5px 8px;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--pgp-ink-soft);
  font-family: var(--pgp-sans);
  font-size: 12px;
  font-weight: 400;
  line-height: 1.3;
  text-align: left;
  white-space: nowrap;
  cursor: pointer;
  outline: none;
}
.pgp-dropdown-item:hover,
.pgp-dropdown-item:focus-visible {
  background: var(--pgp-surface-2);
  color: var(--pgp-ink);
  outline: 1px solid var(--pgp-accent);
  outline-offset: -1px;
}
.pgp-dropdown-item:hover:not(:focus-visible) {
  outline: none;
}
.pgp-dropdown-item[aria-selected="true"] {
  background: var(--pgp-sel);
  color: var(--pgp-ink);
  font-weight: 600;
}
.pgp-dropdown-item[aria-selected="true"]:hover,
.pgp-dropdown-item[aria-selected="true"]:focus-visible {
  background: var(--pgp-surface-2);
  color: var(--pgp-ink);
}
.pgp-dropdown-check {
  width: 12px;
  text-align: center;
  font-size: 11px;
  color: var(--pgp-accent);
  flex-shrink: 0;
}
.pgp-workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
}
.pgp-workspace.with-insp {
  grid-template-columns: minmax(0, 1fr) 328px;
}
.pgp-workspace.with-insp .pgp-node-sub {
  display: none;
}
.pgp-workspace.with-insp .pgp-table th,
.pgp-workspace.with-insp .pgp-table td {
  padding: 5px 6px;
}
.pgp-workspace.with-insp .pgp-table .pgp-node-title {
  max-width: clamp(120px, 16cqi, 200px);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pgp-main {
  min-width: 0;
  overflow: auto;
}
/* Compact Table View */
.pgp-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}
.pgp-table th, .pgp-table td {
  padding: 6px 9px;
  border-bottom: 1px solid var(--pgp-line);
  text-align: left;
  vertical-align: middle;
}
.pgp-table th:first-child, .pgp-table td:first-child {
  padding-left: 14px;
}
.pgp-table th:last-child, .pgp-table td:last-child {
  padding-right: 14px;
}
.pgp-table th {
  position: sticky;
  top: 0;
  z-index: 2;
  background: var(--pgp-surface);
  border-bottom: 1px solid var(--pgp-line-strong);
  color: var(--pgp-ink-faint);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.01em;
  white-space: nowrap;
}
.pgp-table th.num, .pgp-table td.num {
  text-align: right;
  font-family: var(--pgp-mono);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.pgp-table th.active-col {
  color: var(--pgp-ink);
  border-bottom-color: var(--pgp-accent);
}
.pgp-table tbody tr {
  cursor: pointer;
}
.pgp-table tbody tr:hover td {
  background: var(--pgp-surface);
}
.pgp-table tbody tr.selected td {
  background: var(--pgp-sel) !important;
}
.pgp-table tbody tr.selected td:first-child {
  color: var(--pgp-accent);
  font-weight: 700;
}
.pgp-table tbody tr.dimmed {
  opacity: 0.4;
}
.pgp-table tbody tr.never-exec {
  opacity: 0.56;
}
.pgp-subval {
  display: block;
  font-size: 10.5px;
  color: var(--pgp-ink-faint);
  font-weight: 400;
}
/* Aggregated breakdown panel */
.pgp-breakdown {
  border-bottom: 1px solid var(--pgp-line);
  background: var(--pgp-bg);
  padding: 10px 16px 12px;
}
.pgp-bd-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 14px 20px;
}
.pgp-bd-col {
  flex: 1 1 auto;
  min-width: 0;
  max-width: 100%;
}
.pgp-bd-title {
  font-size: 11px;
  font-weight: 600;
  color: var(--pgp-ink-faint);
  margin-bottom: 6px;
}
.pgp-bd-table-wrap {
  width: 100%;
  overflow-x: auto;
  border: 1px solid var(--pgp-line);
}
.pgp-bd-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 11.5px;
}
.pgp-bd-table th, .pgp-bd-table td {
  padding: 4px 8px;
  border-bottom: 1px solid var(--pgp-line);
  text-align: left;
  vertical-align: top;
}
.pgp-bd-table th {
  background: var(--pgp-surface);
  color: var(--pgp-ink-faint);
  font-size: 10.5px;
  font-weight: 600;
  white-space: nowrap;
}
.pgp-bd-table td:first-child {
  overflow-wrap: anywhere;
  min-width: 120px;
}
.pgp-bd-table th.num, .pgp-bd-table td.num {
  text-align: right;
  font-family: var(--pgp-mono);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.pgp-bd-table tbody tr {
  cursor: pointer;
}
.pgp-bd-table tbody tr:hover td {
  background: var(--pgp-surface);
}
.pgp-bd-table tbody tr:last-child td {
  border-bottom: 0;
}
.pgp-node-cell {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 110px;
  padding-left: min(var(--pgp-indent, 0px), 84px);
}
.pgp-depth-arrow {
  color: var(--pgp-ink-faint);
  font-family: var(--pgp-mono);
  font-size: 11px;
  flex-shrink: 0;
}
.pgp-fold-btn {
  appearance: none;
  background: transparent;
  border: 0;
  color: var(--pgp-ink-faint);
  width: 16px;
  height: 16px;
  padding: 0;
  cursor: pointer;
  font-size: 10px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.pgp-fold-btn:hover {
  color: var(--pgp-ink);
}
.pgp-fold-spacer {
  width: 16px;
  flex-shrink: 0;
}
.pgp-node-title {
  font-weight: 600;
  color: var(--pgp-ink);
  min-width: 0;
  overflow-wrap: anywhere;
}
.pgp-node-sub {
  color: var(--pgp-ink-faint);
  font-size: 11px;
  margin-left: 6px;
  font-family: var(--pgp-mono);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 300px;
  /* Takes only the room left over, so it gives way before the node name has to wrap */
  flex: 1 1 0;
  min-width: 0;
}
.pgp-pill {
  display: inline-block;
  font-size: 10.5px;
  font-weight: 500;
  padding: 0px 5px;
  border-radius: 3px;
  border: 1px solid var(--pgp-line-strong);
  color: var(--pgp-ink-soft);
  background: var(--pgp-surface);
  white-space: nowrap;
}
.pgp-pill-warn {
  color: var(--pgp-warn);
  border-color: var(--pgp-warn);
}
.pgp-pill-danger {
  color: var(--pgp-danger);
  border-color: var(--pgp-danger);
}
.pgp-pill-ok {
  color: var(--pgp-ok);
  border-color: var(--pgp-ok);
}
.pgp-pill-blue {
  color: var(--pgp-blue);
  border-color: var(--pgp-blue);
}
.pgp-bar-wrap {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 3px;
}
.pgp-bar-track {
  width: 68px;
  height: 3px;
  background: var(--pgp-surface-2);
  border-radius: 2px;
  overflow: hidden;
  display: flex;
}
.pgp-bar-fill {
  height: 100%;
  background: var(--pgp-accent);
}
.pgp-bar-fill.blue {
  background: var(--pgp-blue);
}
.pgp-heat-1 { background: var(--pgp-heat-1) !important; }
.pgp-heat-2 { background: var(--pgp-heat-2) !important; }
.pgp-heat-3 { background: var(--pgp-heat-3) !important; }
/* Interactive Tree View */
.pgp-tree-wrap {
  padding: 14px 16px;
  overflow: auto;
}
.pgp-tree-node {
  position: relative;
}
.pgp-tree-children {
  margin-left: 20px;
  padding-left: 14px;
  border-left: 1px solid var(--pgp-line-strong);
}
.pgp-tree-card {
  position: relative;
  border: 1px solid var(--pgp-line);
  border-radius: 4px;
  background: var(--pgp-surface);
  padding: 9px 12px;
  margin-bottom: 8px;
  cursor: pointer;
  transition: border-color 80ms ease, background-color 80ms ease;
}
.pgp-tree-children > .pgp-tree-node > .pgp-tree-card::before {
  content: "";
  position: absolute;
  left: -15px;
  top: 18px;
  width: 14px;
  height: 1px;
  background: var(--pgp-line-strong);
}
.pgp-tree-card:hover {
  border-color: var(--pgp-line-strong);
}
.pgp-tree-card.selected {
  border-color: var(--pgp-accent);
  background: var(--pgp-surface-2);
}
.pgp-tree-card.dimmed {
  opacity: 0.4;
}
.pgp-tree-card.never-exec {
  opacity: 0.56;
}
.pgp-tree-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.pgp-tree-left {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex-wrap: wrap;
}
.pgp-tree-metrics {
  display: flex;
  align-items: center;
  gap: 12px;
  font-family: var(--pgp-mono);
  font-variant-numeric: tabular-nums;
  font-size: 11.5px;
  color: var(--pgp-ink-soft);
}
.pgp-tree-qual {
  margin-top: 4px;
  font-family: var(--pgp-mono);
  font-size: 11px;
  color: var(--pgp-ink-faint);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.pgp-tree-bar {
  margin-top: 7px;
  height: 5px;
  background: var(--pgp-bg);
  border-radius: 2px;
  overflow: hidden;
  display: flex;
}
.pgp-tree-bar-self {
  height: 100%;
  background: var(--pgp-accent);
}
.pgp-tree-bar-child {
  height: 100%;
  background: var(--pgp-line-strong);
}
/* Flame / Waterfall View */
.pgp-flame-wrap {
  padding: 10px 16px 14px;
}
.pgp-flame-axis {
  display: grid;
  grid-template-columns: minmax(150px, 34%) minmax(120px, 1fr) minmax(96px, auto);
  gap: 10px;
  align-items: center;
  padding: 2px 4px 7px;
  margin-bottom: 4px;
  border-bottom: 1px solid var(--pgp-line-strong);
  font-size: 11px;
  font-weight: 600;
  color: var(--pgp-ink-faint);
}
.pgp-flame-ticks {
  display: flex;
  justify-content: space-between;
  font-family: var(--pgp-mono);
  font-variant-numeric: tabular-nums;
  font-weight: 500;
}
.pgp-flame-row {
  display: grid;
  grid-template-columns: minmax(150px, 34%) minmax(120px, 1fr) minmax(96px, auto);
  gap: 10px;
  align-items: center;
  padding: 6px 4px;
  border-bottom: 1px solid var(--pgp-line);
  cursor: pointer;
  font-size: 12px;
}
.pgp-flame-row:hover {
  background: var(--pgp-surface);
}
.pgp-flame-row.selected {
  background: var(--pgp-sel);
}
.pgp-flame-row.dimmed {
  opacity: 0.4;
}
.pgp-flame-row.never-exec {
  opacity: 0.56;
}
.pgp-flame-lbl {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  overflow: hidden;
}
.pgp-flame-lbl .pgp-node-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pgp-flame-track {
  position: relative;
  height: 16px;
  background: var(--pgp-surface);
  border: 1px solid var(--pgp-line);
  border-radius: 2px;
  overflow: hidden;
}
.pgp-flame-track::after {
  content: "";
  position: absolute;
  left: 50%;
  top: 0;
  bottom: 0;
  width: 1px;
  background: var(--pgp-line);
  pointer-events: none;
}
.pgp-flame-incl {
  position: absolute;
  top: 2px;
  bottom: 2px;
  background: var(--pgp-line-strong);
  border-radius: 1px;
}
.pgp-flame-excl {
  position: absolute;
  top: 2px;
  bottom: 2px;
  background: var(--pgp-accent);
  border-radius: 1px;
}
.pgp-flame-val {
  text-align: right;
  font-family: var(--pgp-mono);
  font-variant-numeric: tabular-nums;
  font-size: 11.5px;
  white-space: nowrap;
}
/* Text / JSON View */
.pgp-code-wrap {
  padding: 12px 16px 16px;
}
.pgp-code-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
  font-size: 11.5px;
  color: var(--pgp-ink-faint);
}
.pgp-pre {
  margin: 0;
  padding: 12px 14px;
  background: var(--pgp-surface);
  border: 1px solid var(--pgp-line);
  border-radius: 4px;
  font-family: var(--pgp-mono);
  font-size: 12px;
  line-height: 1.55;
  overflow-x: auto;
  color: var(--pgp-ink);
  white-space: pre;
}
.pgp-tok-node { color: var(--pgp-ink); font-weight: 600; }
.pgp-tok-cost { color: var(--pgp-ink-faint); }
.pgp-tok-act { color: var(--pgp-accent); }
.pgp-tok-buf { color: var(--pgp-blue); }
.pgp-tok-warn { color: var(--pgp-warn); }
/* Inspector Panel */
.pgp-inspector {
  border-left: 1px solid var(--pgp-line);
  border-bottom-right-radius: 3px;
  background: var(--pgp-surface);
  padding: 14px 16px;
  overflow-y: auto;
  overflow-x: hidden;
  font-size: 12px;
}
.pgp-inspector .pgp-btn {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}
.pgp-insp-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--pgp-line);
  margin-bottom: 12px;
}
.pgp-insp-title {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--pgp-ink);
  overflow-wrap: anywhere;
  word-break: normal;
}
.pgp-insp-sub {
  font-size: 11px;
  color: var(--pgp-ink-faint);
  margin-top: 2px;
}
.pgp-insp-sec {
  margin-bottom: 12px;
  padding-bottom: 11px;
  border-bottom: 1px solid var(--pgp-line);
}
.pgp-insp-sec:last-child {
  border-bottom: 0;
  margin-bottom: 0;
  padding-bottom: 0;
}
.pgp-insp-sec-title {
  font-size: 11px;
  font-weight: 600;
  color: var(--pgp-ink-faint);
  margin-bottom: 6px;
}
.pgp-kv {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 5px 12px;
  align-items: baseline;
}
.pgp-k {
  color: var(--pgp-ink-faint);
  white-space: nowrap;
}
.pgp-v {
  text-align: right;
  font-family: var(--pgp-mono);
  font-variant-numeric: tabular-nums;
  color: var(--pgp-ink);
  word-break: break-word;
}
.pgp-expr {
  font-family: var(--pgp-mono);
  font-size: 11px;
  background: var(--pgp-bg);
  border: 1px solid var(--pgp-line);
  border-radius: 3px;
  padding: 6px 8px;
  margin-top: 4px;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--pgp-ink-soft);
}
.pgp-worker-tbl {
  width: 100%;
  border-collapse: collapse;
  font-family: var(--pgp-mono);
  font-size: 11px;
  margin-top: 4px;
}
.pgp-worker-tbl th, .pgp-worker-tbl td {
  padding: 3px 5px;
  border-bottom: 1px solid var(--pgp-line);
  text-align: right;
}
.pgp-worker-tbl th:first-child, .pgp-worker-tbl td:first-child {
  text-align: left;
}
@container (max-width: 1420px) {
  .pgp-workspace.with-insp .pgp-table th:nth-child(5),
  .pgp-workspace.with-insp .pgp-table td:nth-child(5),
  .pgp-workspace.with-insp .pgp-table th:nth-child(7),
  .pgp-workspace.with-insp .pgp-table td:nth-child(7) {
    display: none;
  }
}
@container (max-width: 1180px) {
  .pgp-workspace.with-insp .pgp-table .pgp-node-title {
    max-width: none;
    white-space: normal;
    overflow: visible;
    text-overflow: clip;
  }
  .pgp-table th, .pgp-table td { padding: 5px 6px; }
  .pgp-table th:first-child, .pgp-table td:first-child { padding-left: 10px; }
  .pgp-table th:last-child, .pgp-table td:last-child { padding-right: 10px; }
  .pgp-table th.num {
    white-space: normal;
    line-height: 1.2;
  }
  .pgp-bar-track { width: 52px; }
}
@container (max-width: 1100px) {
  .pgp-table .pgp-node-sub { display: none; }
}
@container (max-width: 900px) {
  .pgp-workspace.with-insp {
    grid-template-columns: minmax(0, 1fr);
  }
  .pgp-inspector {
    border-left: 0 !important;
    border-top: 1px solid var(--pgp-line);
    border-bottom-left-radius: 3px;
  }
}
@container (max-width: 600px) {
  .pgp-diag-preview { display: none; }
  .pgp-flame-axis, .pgp-flame-row {
    grid-template-columns: minmax(110px, 42%) minmax(70px, 1fr) auto;
    gap: 6px;
  }
  /* Phone: keep the metric column next to the node name; the rest scrolls sideways */
  .pgp-table .pgp-node-sub, .pgp-table .pgp-depth-arrow { display: none; }
  .pgp-table .pgp-node-cell {
    box-sizing: border-box;
    width: 40cqi;
    min-width: 0;
    flex-wrap: wrap;
    row-gap: 1px;
    padding-left: calc(min(var(--pgp-indent, 0px), 84px) * 0.45);
  }
  .pgp-table .pgp-node-title { flex: 1 1 76px; min-width: 0; overflow-wrap: anywhere; }
  .pgp-table th, .pgp-table td { padding: 6px 6px; }
  .pgp-table th.num { white-space: normal; }
  .pgp-table th:first-child, .pgp-table td:first-child { padding-left: 10px; }
  .pgp-table th:nth-child(5), .pgp-table td:nth-child(5),
  .pgp-table th:nth-child(7), .pgp-table td:nth-child(7) { display: none; }
}
@media (any-pointer: coarse) {
  .pgp-toolbar .pgp-sep { display: none; }
  .pgp-input, .pgp-select { font-size: 16px; max-width: 100%; }
  .pgp-root .pgp-btn, .pgp-compare summary, .pgp-dropdown-trigger,
  .pgp-dropdown-item, .pgp-input { min-height: 44px; }
  .pgp-btn, .pgp-dropdown-trigger { min-width: 44px; }
  .pgp-fold-btn { width: 44px; height: 44px; font-size: 14px; }
  .pgp-fold-spacer { width: 44px; }
  .pgp-table .pgp-node-cell { min-width: 138px; }
  .pgp-table .pgp-node-title { flex-basis: 48px; }
}
.pgp-error {
  padding: 14px;
  color: var(--pgp-danger);
  font-family: var(--pgp-mono);
  font-size: 12px;
}
@media (prefers-reduced-motion: reduce) {
  .pgp-root * { transition: none !important; }
}
`;
