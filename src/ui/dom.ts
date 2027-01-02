export type StyleMap = Record<string, string | undefined>;

export interface DomProps {
  className?: string;
  style?: StyleMap;
  [key: string]: string | number | boolean | StyleMap | undefined;
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: DomProps | null,
  ...children: Array<Node | string | number | false | null | undefined>
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === false) continue;
      if (k === 'className') {
        el.className = String(v);
      } else if (k === 'style' && typeof v === 'object') {
        for (const [sk, sv] of Object.entries(v)) {
          if (sv === undefined) continue;
          if (sk.startsWith('--')) el.style.setProperty(sk, sv);
          else (el.style as unknown as Record<string, string>)[sk] = sv;
        }
      } else if (v === true) {
        el.setAttribute(k, '');
      } else {
        el.setAttribute(k, String(v));
      }
    }
  }
  for (const ch of children) {
    if (ch === undefined || ch === null || ch === false) continue;
    el.appendChild(typeof ch === 'object' ? ch : document.createTextNode(String(ch)));
  }
  return el;
}

export function clearNode(el: Node): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

export function createCopyIcon(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '12');
  svg.setAttribute('height', '12');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.5');
  svg.setAttribute('aria-hidden', 'true');
  const rect = document.createElementNS(ns, 'rect');
  rect.setAttribute('x', '5.5');
  rect.setAttribute('y', '5.5');
  rect.setAttribute('width', '8');
  rect.setAttribute('height', '8');
  rect.setAttribute('rx', '1.5');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M10.5 3.5V3a1.5 1.5 0 0 0-1.5-1.5H3A1.5 1.5 0 0 0 1.5 3v6A1.5 1.5 0 0 0 3 10.5h.5');
  svg.append(rect, path);
  return svg;
}

// A host frame may forbid clipboard writes, and HTTP may lack the API.
// Keep the text inside this viewer and let the user copy it explicitly.
function offerManualCopy(btn: HTMLButtonElement, text: string) {
  const root = btn.closest('.pgp-root');
  if (!root || root.querySelector('.pgp-manual-copy')) return;
  const field = h('textarea', { readOnly: true, spellcheck: 'false', 'aria-label': 'Text to copy' });
  field.value = text;
  const select = h('button', { type: 'button', className: 'pgp-btn' }, 'Select all');
  const close = h('button', { type: 'button', className: 'pgp-btn' }, 'Close');
  const dialog = h('dialog', { className: 'pgp-manual-copy', 'aria-label': 'Copy manually' },
    h('strong', null, 'Copy manually'),
    h('p', null, 'Clipboard access is unavailable. Use Copy from the selection menu or press Ctrl+C or ⌘C.'),
    field, h('div', { className: 'pgp-btn-group' }, select, close));
  const selectText = () => {
    field.focus({ preventScroll: true });
    field.setSelectionRange(0, field.value.length, 'backward');
    field.scrollTop = 0;
  };
  const dismiss = () => {
    dialog.remove();
    // The close event is queued. Don't steal focus from a subsequent action.
    if (document.activeElement === document.body) btn.focus({ preventScroll: true });
  };
  select.addEventListener('click', selectText);
  close.addEventListener('click', () => dialog.close ? dialog.close() : dismiss());
  dialog.addEventListener('close', dismiss, { once: true });
  root.appendChild(dialog);
  // Browsers restore the focused element on close. A tap doesn't always
  // focus the button that invoked the dialog.
  btn.focus({ preventScroll: true });
  if (dialog.showModal) dialog.showModal();
  else dialog.setAttribute('open', '');
  selectText();
}

// A delayed rejection from one action must not open a dialog over a newer
// action in the same viewer. Separate embeds have independent lifetimes.
const lastCopy = new WeakMap<Element, object>();

export function makeCopyButton(
  label: string,
  getText: () => string,
  title?: string,
  small = false
): HTMLButtonElement {
  const lbl = h('span', { 'aria-live': 'polite' }, label);
  const btn = h(
    'button',
    {
      type: 'button',
      className: `pgp-btn pgp-btn-action ${small ? 'pgp-btn-sm' : ''}`,
      title,
    },
    createCopyIcon(),
    lbl
  );
  let reset: ReturnType<typeof setTimeout> | undefined;
  btn.addEventListener('click', async () => {
    const root = btn.closest('.pgp-root');
    if (!root) return;
    const attempt = {};
    lastCopy.set(root, attempt);
    const isCurrent = () => btn.isConnected && lastCopy.get(root) === attempt;
    clearTimeout(reset);
    lbl.textContent = label;
    const text = getText();
    try {
      // Start the native write within the originating click or keypress.
      await navigator.clipboard.writeText(text);
    } catch {
      if (isCurrent()) offerManualCopy(btn, text);
      return;
    }
    if (!isCurrent()) return;
    lbl.textContent = 'Copied';
    reset = setTimeout(() => { lbl.textContent = label; }, 1400);
  });
  return btn;
}
