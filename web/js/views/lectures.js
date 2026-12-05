import { icon } from '../icons.js';
import {
  html, raw, fmtRelative, fmtSignup, fmtClassTime,
  dateKey, dayLabel, serverNow, statusInfo, verdictInfo, debounce,
} from '../format.js';
import {
  badge, emptyState, openSheet, progressBar, toast, switchControl,
} from '../ui.js';
import * as store from '../store.js';
import { openLectureDetail } from '../lecture-detail.js';

const STATUS_OPTIONS = [
  { value: 'all', label: '全部' },
  { value: '1', label: '有余位' },
  { value: '3', label: '未开启' },
  { value: '2', label: '已报满' },
  { value: '4', label: '已结束' },
];

const SORT_OPTIONS = [
  { value: 'start', label: '按上课时间' },
  { value: 'signup', label: '按报名开放时间' },
  { value: 'remaining', label: '按剩余名额' },
];

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const CAMPUSES = ['四平路校区', '嘉定校区', '沪西校区'];

function pageHtml(demo) {
  return html`<div class="page" data-page="lectures">
    <header class="page-head">
      <div class="page-head-main">
        <h1 class="page-title">讲座大厅</h1>
        <p class="page-sub">来自平台的实时列表；点开可查看报名资格与不会被自动抢的原因。</p>
      </div>
      <div class="page-actions">
        ${demo ? raw(html`<span class="page-demo-pill">${raw(icon('info', 'icon-xs'))}演示</span>`) : ''}
        <button class="btn btn-sm btn-secondary" type="button" data-action="refresh-lectures">
          ${raw(icon('refresh', 'icon-sm'))}<span>刷新</span>
        </button>
      </div>
    </header>
    <div data-alert></div>
    <div class="lecture-toolbar">
      <label class="search">
        ${raw(icon('search'))}
        <input type="search" placeholder="搜索讲座、地点" aria-label="搜索讲座" data-search>
      </label>
      <div class="segmented" role="group" aria-label="按状态筛选" data-status-seg>
        ${raw(STATUS_OPTIONS.map((opt) => html`<button type="button" class="segmented-item"
          data-status="${opt.value}">${opt.label}</button>`).join(''))}
      </div>
      <button class="btn btn-sm btn-secondary" type="button" data-action="open-filters">
        ${raw(icon('filter', 'icon-sm'))}<span>筛选</span>
        <span class="badge tone-blue" data-filter-count hidden></span>
      </button>
    </div>
    <div class="lecture-meta">
      <span data-count>正在读取讲座…</span>
      <span data-updated></span>
      <span class="spacer"></span>
      <button type="button" class="section-action sort-button" data-action="open-sort">
        <span data-sort-label>按上课时间</span> ${raw(icon('chevronDown', 'icon-xs'))}
      </button>
    </div>
    <div class="group" data-list>
      <div class="skeleton-row"><div class="skeleton" style="height:74px;width:100%"></div></div>
      <div class="skeleton-row"><div class="skeleton" style="height:74px;width:100%"></div></div>
    </div>
  </div>`;
}

function lectureListBadges(row) {
  const status = statusInfo(row.status);
  const parts = [badge(row.level || '未分级', 'outline'), badge(status.label, status.tone)];
  if (row.blockers?.some((item) => item.code === 'active')) parts.push(badge('抢课中', 'blue'));
  if (row.match?.target && row.status !== 4 && !row.grabbed) parts.push(badge('目标', 'blue'));
  if (row.grabbed) {
    parts.push(badge('已抢到', 'green'));
  } else if (row.failed) {
    parts.push(badge('曾失败', 'red'));
  } else if (row.probe) {
    const info = verdictInfo(row.probe.verdict);
    const redundant = (info.label === '已满' && Number(row.status) === 2)
      || (['有报名资格', '已报名'].includes(info.label));
    if (!redundant) parts.push(badge(info.label, info.tone));
  }
  return parts.join('');
}

function filterCount(filters) {
  let count = 0;
  if (filters.status !== 'all') count += 1;
  if (filters.weekdays) count += 1;
  if (filters.campus) count += 1;
  if (filters.levels.length) count += 1;
  if (filters.onlyTarget) count += 1;
  return count;
}

export default {
  async mount(root, ctx) {
    root.innerHTML = pageHtml(ctx.demo);
    const q = (selector) => root.querySelector(selector);
    let state = store.state;
    let destroyed = false;

    const filters = {
      status: 'all',
      query: '',
      weekdays: null,
      campus: '',
      levels: [],
      onlyTarget: false,
      sort: 'start',
    };

    const rowsSource = () => store.lectures?.rows || [];

    const filtered = () => {
      const query = filters.query.trim().toLowerCase();
      const list = rowsSource().filter((row) => {
        if (filters.status !== 'all' && String(row.status) !== filters.status) return false;
        if (query && !`${row.title} ${row.venue} ${row.level} ${row.uid}`.toLowerCase().includes(query)) {
          return false;
        }
        if (filters.weekdays && !filters.weekdays.includes(row.weekday)) return false;
        if (filters.campus && !(row.venue || '').includes(filters.campus)) return false;
        if (filters.levels.length && !filters.levels.includes(row.level)) return false;
        if (filters.onlyTarget && !row.match?.target) return false;
        return true;
      });
      const now = serverNow();
      const timeKey = filters.sort === 'start' ? 'start_ts' : 'signup_ts';
      if (filters.sort === 'remaining') {
        list.sort((a, b) => b.remaining - a.remaining || (a.signup_ts || 0) - (b.signup_ts || 0));
      } else {
        list.sort((a, b) => {
          const ta = a[timeKey] || 0;
          const tb = b[timeKey] || 0;
          const pastA = ta > 0 && ta < now;
          const pastB = tb > 0 && tb < now;
          if (pastA !== pastB) return pastA ? 1 : -1;
          if (pastA && pastB) return tb - ta;
          if (!ta) return 1;
          if (!tb) return -1;
          return ta - tb;
        });
      }
      return list;
    };

    const updateToolbar = () => {
      root.querySelectorAll('[data-status]').forEach((button) => {
        const selected = button.dataset.status === filters.status;
        button.classList.toggle('is-selected', selected);
        button.setAttribute('aria-pressed', selected ? 'true' : 'false');
      });
      const count = filterCount(filters);
      const badgeEl = q('[data-filter-count]');
      badgeEl.hidden = count === 0;
      badgeEl.textContent = String(count);
      q('[data-sort-label]').textContent =
        SORT_OPTIONS.find((opt) => opt.value === filters.sort)?.label || '排序';
      const rows = filtered();
      const total = rowsSource().length;
      const matched = rowsSource().filter((row) => row.match?.target).length;
      q('[data-count]').textContent = total
        ? `显示 ${rows.length} / ${total} 门 · 符合筛选 ${matched} 门`
        : '暂无讲座数据';
      const fetched = store.lectures?.fetched_at;
      q('[data-updated]').textContent = store.lecturesLoading
        ? '正在更新…'
        : fetched ? `更新于 ${fmtRelative(fetched)}` : '';
    };

    const alertHtml = () => {
      if (!state) return '';
      const expired = state.session?.valid === false;
      if (!expired) return '';
      return html`<div class="alert-banner" role="alert">
        ${raw(icon('alert', 'icon-sm'))}
        <span>登录 Cookie 已过期，讲座列表可能无法更新。重新抓取后重启监控即可恢复。</span>
        <a class="banner-action" href="#/settings">去设置</a>
      </div>`;
    };

    const rowHtml = (row, now) => {
      const status = statusInfo(row.status);
      const percent = row.capacity ? Math.round((row.signup_num / row.capacity) * 100) : 0;
      const tone = row.remaining <= 0 ? 'red' : percent >= 90 ? 'orange' : 'green';
      const signupSoon = row.signup_ts && row.signup_ts > now && row.signup_ts - now <= 900;
      return html`<button type="button" class="lec-row" data-open-lecture="${row.uid}"
        aria-label="${row.title}，${status.label}">
        <div class="lec-head">
          <div class="lec-title-wrap">
            <div class="lec-title">${row.title}</div>
            <div class="lec-badges">
              ${raw(lectureListBadges(row))}
            </div>
          </div>
          <span class="lec-side">${raw(icon('chevronRight', 'list-chevron'))}</span>
        </div>
        <div class="lec-meta">
          <span>${raw(icon('pin'))}${row.venue || '地点待定'}</span>
          <span>${raw(icon('clock'))}${fmtClassTime(row)}</span>
          <span class="${signupSoon ? 't-tint' : ''}">${raw(icon('calendar'))}${fmtSignup(row.signup_ts, now)}</span>
        </div>
        <div class="lec-capacity">
          ${raw(progressBar(percent, { tone, small: true, label: `${row.title} 报名人数占比` }))}
          <span class="lec-capacity-text">剩 ${row.remaining} / ${row.capacity}</span>
        </div>
      </button>`;
    };

    const renderList = () => {
      if (destroyed) return;
      updateToolbar();
      const listEl = q('[data-list]');
      const now = serverNow();
      const session = state?.config?.session_configured;
      if (!session) {
        listEl.innerHTML = emptyState({
          iconName: 'shield',
          title: '还没有配置登录 Cookie',
          text: '讲座列表需要有效的微信登录态。完成抓取后回到这里刷新即可。',
          actions: [{ label: '去设置', tone: 'tinted', icon: 'settings', href: '#/settings' }],
        });
        return;
      }
      if (!store.lectures && store.lecturesError) {
        listEl.innerHTML = emptyState({
          iconName: 'alert',
          title: '读取讲座列表失败',
          text: store.lecturesError.message,
          actions: [
            { label: '重试', tone: 'secondary', action: 'retry-lectures', icon: 'refresh' },
            ...(ctx.demo ? [] : [{ label: '查看演示', tone: 'tinted', action: 'enter-demo' }]),
          ],
        });
        return;
      }
      if (!store.lectures) {
        listEl.innerHTML = `<div class="skeleton-row"><div class="skeleton" style="height:74px;width:100%"></div></div>` +
          `<div class="skeleton-row"><div class="skeleton" style="height:74px;width:100%"></div></div>` +
          `<div class="skeleton-row"><div class="skeleton" style="height:74px;width:100%"></div></div>`;
        return;
      }
      const rows = filtered();
      if (!rows.length) {
        listEl.innerHTML = emptyState({
          iconName: 'search',
          title: '没有符合条件的讲座',
          text: '试试清除搜索词，或放宽状态、星期、校区与级别筛选。',
          actions: [{ label: '清除筛选', tone: 'secondary', action: 'reset-filters', icon: 'refresh' }],
        });
        return;
      }
      if (filters.sort === 'remaining') {
        listEl.innerHTML = rows.map((row) => rowHtml(row, now)).join('');
        return;
      }
      const keyOf = (row) => (filters.sort === 'start' ? row.start_ts : row.signup_ts);
      const groups = new Map();
      for (const row of rows) {
        const ts = keyOf(row);
        const key = ts ? dateKey(ts) : 'unknown';
        if (!groups.has(key)) {
          groups.set(key, { label: ts ? dayLabel(ts, now) : '时间待定', rows: [] });
        }
        groups.get(key).rows.push(row);
      }
      listEl.innerHTML = [...groups.values()].map((group) => html`
        <div class="lec-date">${group.label}</div>
        ${raw(group.rows.map((row) => rowHtml(row, now)).join(''))}`).join('');
    };

    const refresh = async (force = false, button = null) => {
      if (!state?.config?.session_configured) return;
      button?.classList.add('is-busy');
      try {
        await store.loadLectures({ force });
        if (!force) renderList();
      } catch (error) {
        if (force) {
          if (!store.lectures) toast(error.message, { tone: 'error' });
          else toast('更新失败，继续显示上次结果', { tone: 'warning' });
        }
      } finally {
        button?.classList.remove('is-busy');
      }
    };

    const openFilters = () => {
      const draft = {
        weekdays: filters.weekdays ? [...filters.weekdays] : null,
        campus: filters.campus,
        levels: [...filters.levels],
        onlyTarget: filters.onlyTarget,
      };
      const body = html`
        <div class="filter-section">
          <p class="field-label">上课星期</p>
          <div class="chip-row">
            <button type="button" class="chip ${draft.weekdays === null ? 'is-selected' : ''}" data-draft-all>不限</button>
            ${raw(WEEKDAYS.map((label, index) => html`
              <button type="button" class="chip day-chip ${draft.weekdays?.includes(index + 1) ? 'is-selected' : ''}"
                data-draft-day="${index + 1}" aria-label="周${label}">${label}</button>`).join(''))}
          </div>
        </div>
        <div class="filter-section">
          <p class="field-label">校区</p>
          <div class="chip-row">
            <button type="button" class="chip ${!draft.campus ? 'is-selected' : ''}" data-draft-campus="">不限</button>
            ${raw(CAMPUSES.map((campus) => html`
              <button type="button" class="chip ${draft.campus === campus ? 'is-selected' : ''}"
                data-draft-campus="${campus}">${campus.replace('校区', '')}</button>`).join(''))}
          </div>
          <label class="input-wrap" style="margin-top:10px">
            ${raw(icon('pin', 'icon-sm'))}
            <input type="text" placeholder="或输入地点关键词" value="${draft.campus}" data-draft-campus-input>
          </label>
        </div>
        <div class="filter-section">
          <p class="field-label">级别</p>
          <div class="chip-row">
            <button type="button" class="chip ${!draft.levels.length ? 'is-selected' : ''}" data-draft-level="">不限</button>
            ${raw(['校级', '院级'].map((level) => html`
              <button type="button" class="chip ${draft.levels.includes(level) ? 'is-selected' : ''}"
                data-draft-level="${level}">${level}</button>`).join(''))}
          </div>
        </div>
        <div class="filter-section" style="display:flex;align-items:center;gap:12px;border-top:1px solid var(--separator);padding-top:14px">
          <span class="form-label">只看符合监控条件的讲座
            <small>星期、校区、级别都匹配当前监控设置</small>
          </span>
          ${raw(switchControl({ id: 'draft-only-target', checked: draft.onlyTarget, label: '只看符合监控条件' }))}
        </div>`;

      let closeFn = null;
      const rerenderChips = (wrap) => {
        wrap.querySelector('[data-draft-all]')?.classList.toggle('is-selected', draft.weekdays === null);
        wrap.querySelectorAll('[data-draft-day]').forEach((el) => {
          el.classList.toggle('is-selected', Boolean(draft.weekdays?.includes(Number(el.dataset.draftDay))));
        });
        wrap.querySelectorAll('[data-draft-campus]').forEach((el) => {
          el.classList.toggle('is-selected', draft.campus === el.dataset.draftCampus);
        });
        wrap.querySelectorAll('[data-draft-level]').forEach((el) => {
          const level = el.dataset.draftLevel;
          el.classList.toggle('is-selected', level ? draft.levels.includes(level) : !draft.levels.length);
        });
      };

      closeFn = openSheet({
        title: '筛选讲座',
        subtitle: '筛选只作用于当前列表，不会修改监控配置',
        body,
        actions: [
          { label: '重置', tone: 'secondary', close: false, onClick: () => {
            filters.weekdays = null;
            filters.campus = '';
            filters.levels = [];
            filters.onlyTarget = false;
            filters.query = '';
            filters.status = 'all';
            const input = q('[data-search]');
            if (input) input.value = '';
            closeFn?.();
            renderList();
          } },
          { label: '应用', tone: 'primary', close: false, onClick: () => {
            filters.weekdays = draft.weekdays && draft.weekdays.length ? [...draft.weekdays] : null;
            filters.campus = draft.campus.trim();
            filters.levels = [...draft.levels];
            filters.onlyTarget = draft.onlyTarget;
            closeFn?.();
            renderList();
          } },
        ],
        onMount(wrap) {
          wrap.querySelector('[data-draft-all]')?.addEventListener('click', () => {
            draft.weekdays = null;
            rerenderChips(wrap);
          });
          wrap.querySelectorAll('[data-draft-day]').forEach((el) => {
            el.addEventListener('click', () => {
              const day = Number(el.dataset.draftDay);
              const set = new Set(draft.weekdays || []);
              if (set.has(day)) set.delete(day); else set.add(day);
              draft.weekdays = set.size ? [...set].sort((a, b) => a - b) : null;
              rerenderChips(wrap);
            });
          });
          wrap.querySelectorAll('[data-draft-campus]').forEach((el) => {
            el.addEventListener('click', () => {
              draft.campus = el.dataset.draftCampus;
              const input = wrap.querySelector('[data-draft-campus-input]');
              if (input) input.value = draft.campus;
              rerenderChips(wrap);
            });
          });
          wrap.querySelector('[data-draft-campus-input]')?.addEventListener('input', (event) => {
            draft.campus = event.target.value;
            rerenderChips(wrap);
          });
          wrap.querySelectorAll('[data-draft-level]').forEach((el) => {
            el.addEventListener('click', () => {
              const level = el.dataset.draftLevel;
              if (!level) draft.levels = [];
              else if (draft.levels.includes(level)) draft.levels = draft.levels.filter((x) => x !== level);
              else draft.levels = [...draft.levels, level];
              rerenderChips(wrap);
            });
          });
          wrap.querySelector('#draft-only-target')?.addEventListener('change', (event) => {
            draft.onlyTarget = event.target.checked;
          });
        },
      });
    };

    const openSort = () => {
      const body = html`<div class="group">
        ${raw(SORT_OPTIONS.map((opt) => html`
          <button type="button" class="list-row" data-sort-option="${opt.value}">
            <span class="list-main"><span class="list-title">${opt.label}</span></span>
            <span class="list-side">${filters.sort === opt.value ? raw(icon('check')) : ''}</span>
          </button>`).join(''))}
      </div>`;
      const close = openSheet({
        title: '排序方式',
        body,
        actions: [{ label: '取消', tone: 'secondary' }],
        onMount(wrap) {
          wrap.querySelectorAll('[data-sort-option]').forEach((el) => {
            el.addEventListener('click', () => {
              filters.sort = el.dataset.sortOption;
              close();
              renderList();
            });
          });
        },
      });
    };

    const onClick = async (event) => {
      const rowButton = event.target.closest('[data-open-lecture]');
      if (rowButton) {
        const row = rowsSource().find((item) => item.uid === rowButton.dataset.openLecture);
        if (row) {
          openLectureDetail(ctx, row, {
            onProbe: () => {
              renderList();
            },
          });
        }
        return;
      }
      const statusButton = event.target.closest('[data-status]');
      if (statusButton) {
        filters.status = statusButton.dataset.status;
        renderList();
        return;
      }
      const actionEl = event.target.closest('[data-action]');
      if (!actionEl) return;
      const action = actionEl.dataset.action;
      if (action === 'refresh-lectures') {
        event.preventDefault();
        refresh(true, actionEl);
      } else if (action === 'open-filters') {
        event.preventDefault();
        openFilters();
      } else if (action === 'open-sort') {
        event.preventDefault();
        openSort();
      } else if (action === 'retry-lectures') {
        event.preventDefault();
        refresh(true);
      } else if (action === 'reset-filters') {
        event.preventDefault();
        filters.status = 'all';
        filters.query = '';
        filters.weekdays = null;
        filters.campus = '';
        filters.levels = [];
        filters.onlyTarget = false;
        const input = q('[data-search]');
        if (input) input.value = '';
        renderList();
      } else if (action === 'enter-demo') {
        event.preventDefault();
        store.enterDemo();
      }
    };

    root.addEventListener('click', onClick);
    const onSearch = debounce((event) => {
      filters.query = event.target.value;
      renderList();
    }, 180);
    q('[data-search]')?.addEventListener('input', onSearch);

    const unsubscribe = store.subscribe((type) => {
      if (destroyed) return;
      if (type === 'lectures' || type === 'lectures:loading' || type === 'lectures:error') {
        renderList();
      }
    });

    const timer = setInterval(() => {
      if (!document.hidden && state?.config?.session_configured) refresh(false);
    }, 60000);

    renderList();
    if (ctx.demo || state?.config?.session_configured) {
      if (!store.lectures || Date.now() / 1000 - (store.lectures?.fetched_at || 0) > 45) {
        refresh(false);
      }
    }

    return {
      update(next) {
        state = next;
        q('[data-alert]').innerHTML = alertHtml();
      },
      destroy() {
        destroyed = true;
        clearInterval(timer);
        unsubscribe();
        root.removeEventListener('click', onClick);
        q('[data-search]')?.removeEventListener('input', onSearch);
      },
    };
  },
};
