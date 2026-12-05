import { icon } from './icons.js';
import { html, raw, cls } from './format.js';

const layerRoot = () => document.getElementById('layer-root');

/* ------------------------------------------------------------------ 吐司 */
function ensureToastStack() {
  let stack = document.querySelector('.toast-stack');
  if (!stack) {
    stack = document.createElement('div');
    stack.className = 'toast-stack';
    stack.setAttribute('role', 'status');
    stack.setAttribute('aria-live', 'polite');
    layerRoot().appendChild(stack);
  }
  return stack;
}

const TONE_ICON = { success: 'check', error: 'alert', warning: 'alert', info: 'info' };

export function toast(message, { tone = 'info', duration = 3800 } = {}) {
  const stack = ensureToastStack();
  const node = document.createElement('div');
  node.className = 'toast';
  node.dataset.tone = tone;
  node.innerHTML = html`${raw(icon(TONE_ICON[tone] || 'info', 'icon-sm'))}<span>${message}</span>`;
  stack.appendChild(node);
  while (stack.children.length > 3) stack.firstElementChild.remove();
  const close = () => {
    if (!node.isConnected) return;
    node.classList.add('is-leaving');
    setTimeout(() => node.remove(), 260);
  };
  node.addEventListener('click', close);
  setTimeout(close, duration);
  return close;
}

export function announce(message) {
  const region = document.getElementById('live-region');
  if (region) region.textContent = message;
}

/* ------------------------------------------------------------------ 弹层 */
let activeSheet = null;

export function closeSheet() {
  if (!activeSheet) return;
  const { wrapper, previousFocus, onClose } = activeSheet;
  activeSheet = null;
  wrapper.querySelector('.sheet')?.classList.add('is-closing');
  wrapper.querySelector('.sheet-backdrop')?.classList.add('is-closing');
  document.body.classList.remove('is-sheet-open');
  setTimeout(() => wrapper.remove(), 240);
  if (previousFocus && typeof previousFocus.focus === 'function') {
    previousFocus.focus({ preventScroll: true });
  }
  onClose?.();
}

export function openSheet({
  title,
  subtitle = '',
  body = '',
  actions = [],
  className = '',
  onMount,
  onClose,
  dismissible = true,
}) {
  if (activeSheet) closeSheet();
  const wrapper = document.createElement('div');
  const sheetId = `sheet-${Date.now()}`;
  const actionHtml = actions.map((action, index) => {
    const toneClass = {
      primary: 'btn-primary',
      tinted: 'btn-tinted',
      secondary: 'btn-secondary',
      danger: 'btn-danger',
      'danger-solid': 'btn-danger-solid',
      ghost: 'btn-ghost',
    }[action.tone || 'secondary'] || 'btn-secondary';
    return html`<button type="button" class="${cls('btn', toneClass, action.className)}"
      data-sheet-action="${index}" ${action.disabled ? 'disabled' : ''}>
      ${action.icon ? raw(icon(action.icon, 'icon-sm')) : ''}<span>${action.label}</span>
    </button>`;
  }).join('');

  wrapper.innerHTML = html`
    <div class="sheet-backdrop" data-sheet-close></div>
    <section class="${cls('sheet', className)}" role="dialog" aria-modal="true" tabindex="-1"
      aria-labelledby="${sheetId}-title">
      <div class="sheet-grabber" aria-hidden="true"></div>
      <header class="sheet-head">
        <div>
          <h2 class="sheet-title" id="${sheetId}-title">${title}</h2>
          ${subtitle ? raw(html`<p class="sheet-sub">${subtitle}</p>`) : ''}
        </div>
        ${dismissible ? raw(html`<button type="button" class="sheet-close" data-sheet-close aria-label="关闭">
          ${raw(icon('close', 'icon-sm'))}</button>`) : ''}
      </header>
      <div class="sheet-body">${raw(body)}</div>
      ${actions.length ? raw(html`<footer class="sheet-actions">${raw(actionHtml)}</footer>`) : ''}
    </section>`;
  layerRoot().appendChild(wrapper);
  document.body.classList.add('is-sheet-open');

  const sheet = wrapper.querySelector('.sheet');
  const previousFocus = document.activeElement;
  activeSheet = { wrapper, previousFocus, onClose, dismissible };

  wrapper.addEventListener('click', (event) => {
    if (event.target.closest('[data-sheet-close]') && dismissible) {
      closeSheet();
      return;
    }
    const actionButton = event.target.closest('[data-sheet-action]');
    if (actionButton) {
      const action = actions[Number(actionButton.dataset.sheetAction)];
      if (!action) return;
      const result = action.onClick?.({ close: closeSheet, button: actionButton });
      if (action.close !== false) closeSheet();
      return result;
    }
    if (activeSheet?.dismissible && event.key === 'Escape') closeSheet();
  });

  const keyHandler = (event) => {
    if (event.key === 'Escape' && activeSheet?.dismissible) {
      event.preventDefault();
      closeSheet();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusables = [...sheet.querySelectorAll(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )].filter((el) => el.offsetParent !== null);
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
  wrapper.addEventListener('keydown', keyHandler);

  setTimeout(() => {
    const target = sheet.querySelector('[data-autofocus]') || sheet;
    target?.focus({ preventScroll: true });
  }, 40);

  onMount?.(wrapper, closeSheet);
  return closeSheet;
}

export function confirmSheet({
  title,
  message,
  confirmLabel = '确定',
  cancelLabel = '取消',
  tone = 'danger',
}) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    openSheet({
      title,
      body: html`<p class="t-body t-secondary" style="margin:2px 0 6px">${message}</p>`,
      actions: [
        { label: cancelLabel, tone: 'secondary', close: false, onClick: () => { done(false); closeSheet(); } },
        { label: confirmLabel, tone: tone === 'danger' ? 'danger-solid' : 'primary', close: false,
          onClick: () => { done(true); closeSheet(); } },
      ],
      onClose: () => done(false),
    });
  });
}

/* ------------------------------------------------------------------ 剪贴板 */
export async function copyText(text, successMessage = '已复制') {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    try {
      document.execCommand('copy');
    } catch {
      toast('复制失败，请手动选择文本', { tone: 'error' });
      area.remove();
      return false;
    }
    area.remove();
  }
  toast(successMessage, { tone: 'success', duration: 2000 });
  return true;
}

/* ------------------------------------------------------------------ 主题 */
const THEME_KEY = 'gdjt-console-theme';

export function getTheme() {
  let stored = null;
  try {
    stored = localStorage.getItem(THEME_KEY);
  } catch {
    stored = null;
  }
  if (stored === 'light' || stored === 'dark') return stored;
  const host = document.documentElement.getAttribute('data-theme');
  if (host === 'light' || host === 'dark') return host;
  return 'auto';
}

export function applyTheme(theme) {
  const value = ['auto', 'light', 'dark'].includes(theme) ? theme : 'auto';
  document.documentElement.dataset.theme = value;
  document.documentElement.style.colorScheme = value === 'auto' ? 'light dark' : value;
  try {
    localStorage.setItem(THEME_KEY, value);
  } catch {
    /* 浏览器禁用存储时忽略 */
  }
  document.querySelectorAll('[data-theme-option]').forEach((el) => {
    const selected = el.dataset.themeOption === value;
    el.classList.toggle('is-selected', selected);
    el.setAttribute('aria-pressed', selected ? 'true' : 'false');
  });
}

/* ------------------------------------------------------------------ 小组件 */
export function pill(label, tone = 'gray', { dot = true } = {}) {
  const toneClass = tone === 'gray' ? '' : `is-${tone}`;
  return html`<span class="${cls('pill', toneClass)}">${dot ? raw(html`<span class="dot"></span>`) : ''}${label}</span>`;
}

export function badge(label, tone = 'gray') {
  return html`<span class="${cls('badge', `tone-${tone}`)}">${label}</span>`;
}

export function progressBar(percent, { tone = 'blue', small = false, label = '' } = {}) {
  const value = Math.max(0, Math.min(100, Number(percent) || 0));
  const toneClass = tone === 'blue' ? '' : `is-${tone}`;
  return html`<div class="${cls('progress', small && 'progress-sm')}" role="progressbar"
    aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(value)}"
    aria-label="${label}">
    <div class="${cls('progress-fill', toneClass)}" style="width:${value}%"></div>
  </div>`;
}

export function emptyState({ iconName = 'info', title, text = '', actions = [] }) {
  const actionsHtml = actions.map((action) => {
    const tone = action.tone || 'secondary';
    const clsName = tone === 'primary' ? 'btn-primary'
      : tone === 'tinted' ? 'btn-tinted' : tone === 'ghost' ? 'btn-ghost' : 'btn-secondary';
    const inner = html`${action.icon ? raw(icon(action.icon, 'icon-sm')) : ''}${action.label}`;
    if (action.href) {
      return html`<a class="${cls('btn', clsName, 'btn-sm')}" href="${action.href}">${raw(inner)}</a>`;
    }
    return html`<button type="button" class="${cls('btn', clsName, 'btn-sm')}"
      data-action="${action.action || ''}">${raw(inner)}</button>`;
  }).join('');
  return html`<div class="empty">
    ${raw(icon(iconName))}
    <p class="empty-title">${title}</p>
    ${text ? raw(html`<p class="empty-text">${text}</p>`) : ''}
    ${actionsHtml ? raw(html`<div class="empty-actions">${raw(actionsHtml)}</div>`) : ''}
  </div>`;
}

export function skeletonRows(count = 3, lines = 2) {
  return Array.from({ length: count }, () => html`<div class="skeleton-row" aria-hidden="true">
    <div class="skeleton" style="width:34px;height:34px;border-radius:9px"></div>
    <div class="skeleton-lines">
      ${Array.from({ length: lines }, (_, index) => html`<div class="skeleton"
        style="height:${index === 0 ? 13 : 10}px;width:${index === 0 ? 62 : 38}%"></div>`)}
    </div>
  </div>`).join('');
}

export function switchControl({ id, checked = false, disabled = false, label }) {
  return html`<label class="switch" aria-label="${label || ''}">
    <input type="checkbox" id="${id}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}>
    <span class="switch-track"></span>
  </label>`;
}

/* ------------------------------------------------------------------ 图表提示 */
export function initVizTooltips() {
  const tip = document.createElement('div');
  tip.className = 'viz-tip';
  document.body.appendChild(tip);
  let current = null;
  const show = (target, x, y) => {
    const text = target.dataset.tip;
    if (!text) return;
    tip.textContent = text;
    tip.classList.add('is-visible');
    const pad = 12;
    const rect = tip.getBoundingClientRect();
    let left = x + pad;
    let top = y + pad;
    if (left + rect.width > window.innerWidth - 8) left = x - rect.width - pad;
    if (top + rect.height > window.innerHeight - 8) top = y - rect.height - pad;
    tip.style.left = `${Math.max(8, left)}px`;
    tip.style.top = `${Math.max(8, top)}px`;
  };
  const hide = () => {
    tip.classList.remove('is-visible');
    current = null;
  };
  document.addEventListener('pointerover', (event) => {
    const target = event.target.closest('[data-tip]');
    if (!target) return;
    current = target;
    show(target, event.clientX, event.clientY);
  });
  document.addEventListener('pointermove', (event) => {
    if (current) show(current, event.clientX, event.clientY);
  });
  document.addEventListener('pointerout', (event) => {
    if (current && !current.contains(event.relatedTarget)) hide();
  });
  document.addEventListener('focusin', (event) => {
    const target = event.target.closest('[data-tip]');
    if (!target) return;
    const rect = target.getBoundingClientRect();
    show(target, rect.left + rect.width / 2, rect.bottom);
  });
  document.addEventListener('focusout', hide);
}

/* ------------------------------------------------------------------ 工具 */
export function setBusy(button, busy) {
  if (!button) return;
  button.classList.toggle('is-busy', busy);
  button.disabled = busy;
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function parseHashQuery() {
  return new URLSearchParams(location.search);
}
