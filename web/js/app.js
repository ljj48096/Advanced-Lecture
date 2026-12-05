import { icon } from './icons.js';
import {
  html, raw, cls, serverNow, fmtClock, setClockOffset, monitorPhaseInfo,
} from './format.js';
import * as store from './store.js';
import {
  toast, openSheet, closeSheet, confirmSheet, applyTheme, getTheme, initVizTooltips,
  announce,
} from './ui.js';

import overviewView from './views/overview.js';
import lecturesView from './views/lectures.js';
import grabView from './views/grab.js';
import recordsView from './views/records.js';
import logsView from './views/logs.js';
import notifyView from './views/notifications.js';
import settingsView from './views/settings.js';

const NAV = [
  { id: 'overview', label: '概览', icon: 'overview', group: '工作台' },
  { id: 'lectures', label: '讲座', icon: 'lectures', group: '工作台' },
  { id: 'grab', label: '抢课', icon: 'grab', group: '工作台' },
  { id: 'records', label: '记录', icon: 'records', group: '工作台' },
  { id: 'logs', label: '日志', icon: 'logs', group: '系统' },
  { id: 'notify', label: '通知', icon: 'notify', group: '系统' },
  { id: 'settings', label: '设置', icon: 'settings', group: '系统' },
];

const VIEWS = {
  overview: { title: '概览', view: overviewView },
  lectures: { title: '讲座大厅', view: lecturesView },
  grab: { title: '抢课', view: grabView },
  records: { title: '记录', view: recordsView },
  logs: { title: '日志', view: logsView },
  notify: { title: '通知', view: notifyView },
  settings: { title: '设置', view: settingsView },
};

const TABS = [
  { id: 'overview', label: '概览', icon: 'overview' },
  { id: 'lectures', label: '讲座', icon: 'lectures' },
  { id: 'grab', label: '抢课', icon: 'grab' },
  { id: 'records', label: '记录', icon: 'records' },
  { id: 'more', label: '更多', icon: 'more' },
];

let currentSection = null;
let currentView = null;
let currentViewModule = null;
let leaveGuard = null;
let fatalShown = false;
let lastState = null;
let lastErrorToast = 0;
let routeToken = 0;

const ctx = {
  store,
  demo: store.demo,
  go(section) {
    if (location.hash === `#/${section}`) return;
    location.hash = `#/${section}`;
  },
  refreshState: store.refreshState,
  toast,
  announce,
  openSheet,
  closeSheet,
  confirmSheet,
  toggleMonitor,
  setLeaveGuard(fn) {
    leaveGuard = fn;
  },
};

function parseSection() {
  const rawHash = location.hash.replace(/^#\/?/, '').split('?')[0];
  return VIEWS[rawHash] ? rawHash : 'overview';
}

function renderShell() {
  const sidebar = document.getElementById('sidebar');
  const groups = [...new Set(NAV.map((item) => item.group))];
  sidebar.innerHTML = html`
    <div class="sidebar-head">
      <div class="wordmark">高等讲堂<span class="wordmark-dot" aria-hidden="true"></span></div>
      <p class="sidebar-sub">讲座监控控制台</p>
    </div>
    ${raw(groups.map((group) => html`
      <nav class="nav-group" aria-label="${group}">
        <p class="nav-label">${group}</p>
        ${raw(NAV.filter((item) => item.group === group).map((item) => html`
          <a class="nav-item" href="#/${item.id}" data-nav="${item.id}">
            ${raw(icon(item.icon))}
            <span>${item.label}</span>
            ${item.id === 'grab' ? raw(html`<span class="nav-badge" data-nav-badge hidden></span>`) : ''}
          </a>`).join(''))}
      </nav>`).join(''))}
    <div class="sidebar-foot">
      <div class="conn-row">
        <span class="dot" data-conn-dot></span>
        <span data-conn-text>正在连接…</span>
        <time class="clock js-clock">--:--</time>
      </div>
      <div class="sidebar-actions">
        <button class="btn btn-sm btn-tinted" type="button" data-action="toggle-monitor" style="flex:1">
          ${raw(icon('play', 'icon-sm'))}<span data-toggle-label>启动监控</span>
        </button>
        <a class="btn btn-sm btn-secondary btn-icon" href="#/settings" aria-label="设置">
          ${raw(icon('settings', 'icon-sm'))}
        </a>
      </div>
    </div>`;

  const tabbar = document.getElementById('tabbar');
  tabbar.innerHTML = TABS.map((tab) => html`
    <a class="tabbar-item" href="#/${tab.id === 'more' ? currentSection || 'overview' : tab.id}"
      data-tab="${tab.id}" ${tab.id === 'more' ? raw('data-action="open-more"') : ''}>
      ${raw(icon(tab.icon))}<span>${tab.label}</span>
    </a>`).join('');

  const topbar = document.getElementById('topbar');
  topbar.innerHTML = html`
    <div class="topbar-context">
      <span class="dot" data-conn-dot></span><span>本地控制台</span>
    </div>
    <div class="mobile-brand">
      <span class="dot is-green" data-conn-dot></span><span>高等讲堂</span>
    </div>
    <div class="topbar-trailing">
      <time class="topbar-clock js-clock">--:--:--</time>
      <a class="pill is-stopped" href="#/grab" data-top-status><span class="dot"></span>正在连接</a>
      <button class="btn btn-sm btn-tinted" type="button" data-action="toggle-monitor" data-top-toggle>
        ${raw(icon('play', 'icon-sm'))}<span data-toggle-label>启动</span>
      </button>
    </div>`;
}

function syncClock() {
  const text = fmtClock(serverNow());
  document.querySelectorAll('.js-clock').forEach((el) => {
    el.textContent = text;
  });
}

function updateNav() {
  document.querySelectorAll('[data-nav]').forEach((el) => {
    const active = el.dataset.nav === currentSection;
    el.classList.toggle('is-active', active);
    if (active) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  });
  const isMore = !TABS.some((tab) => tab.id === currentSection);
  document.querySelectorAll('[data-tab]').forEach((el) => {
    const active = el.dataset.tab === currentSection || (el.dataset.tab === 'more' && isMore);
    el.classList.toggle('is-active', active);
    if (active) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  });
}

function updateMonitorButtons(state) {
  const running = Boolean(state?.monitor?.running);
  const connected = store.connected;
  const external = Boolean(state?.monitor?.external);
  document.querySelectorAll('[data-action="toggle-monitor"]').forEach((button) => {
    button.disabled = !connected || external;
    button.classList.toggle('btn-tinted', !running);
    button.classList.toggle('btn-danger', running);
    const iconEl = button.querySelector('.icon');
    const nextIcon = running ? 'stop' : 'play';
    if (iconEl && iconEl.dataset.icon !== nextIcon) {
      const holder = document.createElement('span');
      holder.innerHTML = icon(nextIcon, 'icon-sm');
      const nextEl = holder.firstElementChild;
      if (nextEl) {
        nextEl.dataset.icon = nextIcon;
        iconEl.replaceWith(nextEl);
      }
    }
    const label = button.querySelector('[data-toggle-label]');
    if (label) label.textContent = running ? '停止监控' : '启动监控';
    if (running) {
      button.title = external ? '监控由其他终端启动，请到原终端停止' : '停止监控';
    } else {
      button.title = connected ? '启动监控' : '控制台未连接';
    }
  });
}

function updateTopStatus(state) {
  const el = document.querySelector('[data-top-status]');
  if (!el) return;
  if (!store.connected) {
    el.className = 'pill is-error';
    el.innerHTML = '<span class="dot"></span>未连接';
    return;
  }
  const running = Boolean(state?.monitor?.running);
  const phase = state?.monitor?.phase || 'stopped';
  const info = monitorPhaseInfo(phase, running);
  const text = running
    ? (phase === 'starting' ? '正在启动' : '运行中')
    : (phase === 'error' ? '启动失败' : '已停止');
  const pillClass = { green: 'is-running', orange: 'is-warning', red: 'is-error',
    blue: 'is-info', gray: 'is-stopped' }[info.tone] || 'is-stopped';
  el.className = `pill ${pillClass}`;
  el.innerHTML = html`<span class="dot"></span>${text}`;
}

function updateSidebarState(state) {
  const connected = store.connected;
  const running = Boolean(state?.monitor?.running);
  const text = !connected ? '控制台未连接'
    : running ? '监控运行中' : (state?.monitor?.phase === 'error' ? '监控启动失败' : '控制台已连接');
  document.querySelectorAll('[data-conn-dot]').forEach((dot) => {
    dot.className = cls('dot',
      !connected ? 'is-red' : running ? 'is-green' : 'is-gray');
  });
  document.querySelectorAll('[data-conn-text]').forEach((el) => {
    el.textContent = text;
  });
  const badge = document.querySelector('[data-nav-badge]');
  if (badge) {
    const count = Array.isArray(state?.active) && running ? state.active.length : 0;
    badge.hidden = count === 0;
    badge.textContent = String(count);
  }
  updateMonitorButtons(state);
  updateTopStatus(state);
}

function updateBanners(state) {
  const offline = document.getElementById('offline-banner');
  if (offline) {
    offline.hidden = store.connected;
    if (!store.connected) {
      offline.innerHTML = html`${raw(icon('alert', 'icon-sm'))}
        <span>与本地控制台的连接已断开，正在重试…</span>
        <button class="banner-action" type="button" data-action="retry">立即重试</button>`;
    }
  }
  const stale = document.getElementById('stale-banner');
  if (stale) {
    const show = Boolean(store.connected && state?.monitor?.running && state?.monitor?.config_stale);
    stale.hidden = !show;
    if (show) {
      stale.innerHTML = html`${raw(icon('info', 'icon-sm'))}
        <span>配置已修改，重启监控后生效。</span>
        <button class="banner-action" type="button" data-action="restart-monitor">重启监控</button>`;
    }
  }
}

function applyState(state) {
  lastState = state;
  setClockOffset(Number(state.server_now || state.now) - Number(state.now || 0));
  syncClock();
  updateSidebarState(state);
  updateBanners(state);
  if (!currentView) {
    if (fatalShown) {
      fatalShown = false;
      const view = document.getElementById('view');
      if (view) view.innerHTML = '';
    }
    route();
  } else {
    try {
      currentView.update?.(state);
    } catch (error) {
      console.error('[view update]', error);
    }
  }
}

function renderFatal(error) {
  if (store.state || fatalShown) return;
  fatalShown = true;
  currentSection = null;
  const root = document.getElementById('view');
  root.innerHTML = html`<div class="fatal-state">
    ${raw(icon('alert'))}
    <h1 class="fatal-title">无法连接本地控制台</h1>
    <p class="fatal-text">${error?.message || 'webui.py 可能没有运行，或者端口被占用。'}</p>
    <div class="fatal-actions">
      <button class="btn btn-secondary" type="button" data-action="retry">重新连接</button>
      <button class="btn btn-tinted" type="button" data-action="enter-demo">查看界面演示</button>
    </div>
  </div>`;
  updateSidebarState(null);
  updateBanners(null);
}

async function route(force = false) {
  if (!store.state && !fatalShown) return;
  const section = parseSection();
  if (section === currentSection && currentView && !force) return;

  if (currentSection && section !== currentSection && leaveGuard) {
    const ok = await leaveGuard();
    if (!ok) {
      history.replaceState(null, '', `#/${currentSection}`);
      return;
    }
    leaveGuard = null;
  }

  currentSection = section;
  currentView?.destroy?.();
  currentView = null;
  currentViewModule = null;
  leaveGuard = null;

  const root = document.getElementById('view');
  root.innerHTML = '';
  const entry = VIEWS[section];
  document.title = `${entry.title} · 高等讲堂`;
  updateNav();
  window.scrollTo(0, 0);

  const token = ++routeToken;
  try {
    const mounted = await entry.view.mount(root, ctx);
    if (token !== routeToken) {
      mounted?.destroy?.();
      return;
    }
    currentView = mounted;
    currentViewModule = entry.view;
    if (lastState) currentView.update?.(lastState);
  } catch (error) {
    console.error('[route]', error);
    root.innerHTML = html`<div class="fatal-state">
      ${raw(icon('alert'))}
      <h1 class="fatal-title">页面加载失败</h1>
      <p class="fatal-text">${error?.message || '未知错误'}</p>
      <div class="fatal-actions">
        <button class="btn btn-secondary" type="button" data-action="retry-route">重试</button>
      </div>
    </div>`;
  }
}

async function toggleMonitor(button) {
  const state = store.state;
  if (!state) {
    toast('控制台还没有连接', { tone: 'error' });
    return;
  }
  if (!store.connected) {
    toast('控制台未连接，无法操作', { tone: 'error' });
    return;
  }
  if (state.monitor.running) {
    if (state.monitor.external) {
      toast(`监控由其他终端启动（PID ${state.monitor.pid || '未知'}），请到原终端停止`, { tone: 'warning' });
      return;
    }
    const activeCount = state.active?.length || 0;
    if (activeCount > 0) {
      const ok = await confirmSheet({
        title: '停止监控？',
        message: `还有 ${activeCount} 门课正在抢。停止后本次抢课会立即中断，已抢到的结果不受影响。`,
        confirmLabel: '停止监控',
        tone: 'danger',
      });
      if (!ok) return;
    }
    button?.classList.add('is-busy');
    try {
      await store.stopMonitor();
      toast('监控已停止', { tone: 'success' });
    } catch (error) {
      toast(error.message, { tone: 'error' });
    } finally {
      button?.classList.remove('is-busy');
    }
    return;
  }
  if (!state.setup?.session) {
    toast('先配置登录 Cookie，再启动监控', { tone: 'warning' });
    ctx.go('settings');
    return;
  }
  button?.classList.add('is-busy');
  try {
    await store.startMonitor();
    toast(store.demo ? '演示模式：已模拟启动监控' : '正在启动监控…', {
      tone: 'success',
    });
  } catch (error) {
    toast(error.message, { tone: 'error' });
    if (error.code === 'no_session') ctx.go('settings');
  } finally {
    button?.classList.remove('is-busy');
  }
}

async function restartMonitor() {
  try {
    await store.restartMonitor();
    toast('监控已重启，新配置已生效', { tone: 'success' });
  } catch (error) {
    toast(error.message, { tone: 'error' });
  }
}

function openMoreSheet() {
  const body = html`
    <div class="group">
      ${raw(['logs', 'notify', 'settings'].map((id) => {
        const item = NAV.find((n) => n.id === id);
        return html`<a class="list-row" href="#/${item.id}" data-close-sheet>
          <span class="list-leading">${raw(icon(item.icon))}</span>
          <span class="list-main"><span class="list-title">${item.label}</span></span>
          ${raw(icon('chevronRight', 'list-chevron'))}
        </a>`;
      }).join(''))}
    </div>
    <div class="group">
      <div class="theme-row">
        <p class="field-label">外观</p>
        <div class="segmented" role="group" aria-label="外观主题">
          ${raw([['auto', '跟随系统'], ['light', '浅色'], ['dark', '深色']].map(([value, label]) => html`
            <button type="button" class="segmented-item" data-theme-option="${value}"
              aria-pressed="false">${label}</button>`).join(''))}
        </div>
      </div>
      ${store.demo && !store.demoForced ? raw(html`<button type="button" class="list-row" data-action="exit-demo">
        <span class="list-leading">${raw(icon('external'))}</span>
        <span class="list-main"><span class="list-title">退出演示模式</span>
          <span class="list-sub">返回连接本地控制台的界面</span></span>
      </button>`) : raw(html`<button type="button" class="list-row" data-action="enter-demo">
        <span class="list-leading">${raw(icon('bolt'))}</span>
        <span class="list-main"><span class="list-title">界面演示</span>
          <span class="list-sub">用示例数据预览控制台，不会连接平台</span></span>
      </button>`)}
    </div>
    <div class="group">
      <div class="list-row">
        <span class="list-leading">${raw(icon('info'))}</span>
        <span class="list-main"><span class="list-title">关于</span>
          <span class="list-sub">仅供学习研究 · 请遵守平台管理规定</span></span>
        <span class="list-value">v${store.state?.version || '1.0.0'}</span>
      </div>
    </div>`;

  openSheet({
    title: '更多',
    className: 'more-sheet',
    body,
    actions: [{ label: '完成', tone: 'secondary' }],
    onMount(root, close) {
      applyTheme(getTheme());
      root.querySelectorAll('[data-theme-option]').forEach((el) => {
        el.addEventListener('click', () => applyTheme(el.dataset.themeOption));
      });
      root.querySelectorAll('[data-close-sheet]').forEach((el) => {
        el.addEventListener('click', () => close());
      });
      root.querySelector('[data-action="exit-demo"]')?.addEventListener('click', () => {
        close();
        store.exitDemo();
      });
    },
  });
}

function bindGlobalEvents() {
  document.addEventListener('click', (event) => {
    const actionEl = event.target.closest('[data-action]');
    if (actionEl) {
      const action = actionEl.dataset.action;
      if (action === 'toggle-monitor') {
        event.preventDefault();
        toggleMonitor(actionEl);
        return;
      }
      if (action === 'open-more') {
        event.preventDefault();
        openMoreSheet();
        return;
      }
      if (action === 'retry') {
        event.preventDefault();
        store.refreshState();
        return;
      }
      if (action === 'retry-route') {
        event.preventDefault();
        route(true);
        return;
      }
      if (action === 'restart-monitor') {
        event.preventDefault();
        restartMonitor();
        return;
      }
      if (action === 'enter-demo') {
        event.preventDefault();
        store.enterDemo();
        return;
      }
    }
  });

  window.addEventListener('hashchange', () => {
    route();
  });

  window.addEventListener('scroll', () => {
    const topbar = document.getElementById('topbar');
    if (topbar) topbar.classList.toggle('is-scrolled', window.scrollY > 4);
  }, { passive: true });
}

export async function init() {
  applyTheme(getTheme());
  initVizTooltips();
  renderShell();
  if (store.demo) {
    const contentWrap = document.querySelector('.content-wrap');
    const banner = document.createElement('div');
    banner.className = 'demo-banner';
    banner.innerHTML = html`${raw(icon('info', 'icon-sm'))}
      <span>${store.demoForced
        ? '静态预览 · 数据为示例，不会连接平台；真实操作请在本机运行 python webui.py。'
        : '演示模式 · 界面预览，数据为示例，不会连接平台或执行抢课。'}</span>
      <span class="spacer"></span>
      ${store.demoForced ? '' : raw('<button type="button" data-action="exit-demo">退出</button>')}`;
    banner.querySelector('[data-action="exit-demo"]')?.addEventListener('click', () => store.exitDemo());
    contentWrap.insertBefore(banner, contentWrap.firstChild);
  }
  bindGlobalEvents();
  store.subscribe((type, payload) => {
    if (type === 'state') {
      applyState(payload);
    } else if (type === 'error') {
      if (!store.state) {
        renderFatal(payload);
      } else {
        updateSidebarState(null);
        updateBanners(null);
        const nowMs = Date.now();
        if (nowMs - lastErrorToast > 15000) {
          lastErrorToast = nowMs;
          toast(payload.message || '与本地控制台的连接已断开', { tone: 'error' });
        }
      }
    }
  });
  syncClock();
  setInterval(syncClock, 1000);
  await store.refreshState();
}

init();
