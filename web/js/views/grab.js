import { icon } from '../icons.js';
import {
  html, raw, fmtDuration, fmtRelative, serverNow, cleanNote, phaseInfo,
} from '../format.js';
import { emptyState, openSheet, progressBar } from '../ui.js';
import * as store from '../store.js';
import { openJobSheet } from '../job-ui.js';

function cleanTitle(title) {
  return String(title || '').replace(/^\[[^\]]*\]\s*/, '');
}

function pageHtml(demo) {
  return html`<div class="page" data-page="grab">
    <header class="page-head">
      <div class="page-head-main">
        <h1 class="page-title">抢课</h1>
        <p class="page-sub">监控按配置筛选讲座，到点自动提交；抢到后发通知并停止监控该门。</p>
      </div>
      <div class="page-actions">
        ${demo ? raw(html`<span class="page-demo-pill">${raw(icon('info', 'icon-xs'))}演示</span>`) : ''}
        <button class="btn btn-sm btn-secondary" type="button" data-action="selftest">
          ${raw(icon('shield', 'icon-sm'))}<span>自检</span>
        </button>
      </div>
    </header>

    <div data-alert></div>
    <div data-strip></div>

    <div class="grab-layout">
      <div>
        <section class="section">
          <div class="section-head">
            <h2>正在抢课</h2>
            <span class="section-note" data-active-note></span>
          </div>
          <div class="group" data-active></div>
        </section>

        <section class="section">
          <div class="section-head">
            <h2>跳过原因</h2>
            <span class="section-note">同一原因只提示一次</span>
            <button class="section-action" type="button" data-action="all-skips">全部</button>
          </div>
          <div class="group" data-skips></div>
        </section>
      </div>

      <aside class="overview-rail">
        <section class="section">
          <div class="section-head">
            <h2>级别限抢</h2>
            <a class="section-action" href="#/settings">调整</a>
          </div>
          <div class="group" data-quotas></div>
        </section>

        <section class="section">
          <div class="section-head">
            <h2>扫描节奏</h2>
            <a class="section-action" href="#/settings">调整</a>
          </div>
          <div class="group" data-rhythm></div>
        </section>
      </aside>
    </div>
  </div>`;
}

function stripHtml(state) {
  const running = Boolean(state.monitor?.running);
  const phase = state.monitor?.phase || 'stopped';
  const active = state.active?.length || 0;
  const external = Boolean(state.monitor?.external);
  const statusText = !running
    ? (phase === 'error' ? '监控启动失败' : '监控未运行')
    : phase === 'starting' ? '正在启动监控' : external ? '由外部终端运行' : '监控运行中';
  const sub = !running
    ? (state.monitor?.error || '启动后自动扫描并抢课，保持电脑不休眠。')
    : `已运行 ${fmtDuration(state.monitor.uptime)} · ${active ? `${active} 门正在抢` : '等待下一门符合条件的课'}`;
  return html`<div class="monitor-strip">
    <span class="dot ${running ? 'is-green' : phase === 'error' ? 'is-red' : 'is-gray'}"></span>
    <div class="monitor-strip-main">
      <div class="monitor-strip-title">${statusText}
        ${state.monitor?.config_stale ? raw(html`<span class="badge tone-orange">配置待重启</span>`) : ''}
      </div>
      <div class="monitor-strip-sub">${sub}</div>
    </div>
    <button class="btn btn-sm ${running ? 'btn-danger' : 'btn-tinted'}" type="button"
      data-action="toggle-grab" ${external ? 'disabled title="由其他终端启动"' : ''}>
      ${raw(icon(running ? 'stop' : 'play', 'icon-sm'))}<span data-toggle-text>${running ? '停止' : '启动'}</span>
    </button>
  </div>`;
}

function progressInfo(entry) {
  const now = serverNow();
  if (entry.phase === 'waiting') {
    const open = Number(entry.open_ts || 0);
    const start = Number(entry.started_at || now);
    const total = Math.max(1, open - start);
    return {
      percent: open > start ? Math.max(0, Math.min(100, ((now - start) / total) * 100)) : 100,
      tone: 'blue',
      label: open ? `距开放 ${fmtDuration(Math.max(0, open - now))}` : '等待报名开放',
      right: entry.attempts ? `已提交 ${entry.attempts} 次` : '凭证码已就绪',
    };
  }
  if (entry.phase === 'confirming') {
    return {
      percent: 100,
      tone: 'orange',
      label: '等待平台确认报名结果（最多 100 秒）',
      right: `${entry.attempts || 0} 次提交`,
    };
  }
  const elapsed = Math.max(0, now - Number(entry.started_at || now));
  return {
    percent: Math.min(100, (elapsed / 180) * 100),
    tone: 'green',
    label: `本轮 ${fmtDuration(elapsed)} / 03:00`,
    right: `已提交 ${entry.attempts || 0} 次`,
  };
}

function activeHtml(state) {
  const running = Boolean(state.monitor?.running);
  const active = state.active || [];
  if (!running) {
    return emptyState({
      iconName: 'play',
      title: '监控未运行',
      text: '启动后会自动扫描讲座列表，在报名开放前进入抢课。',
      actions: [{ label: '启动监控', tone: 'primary', action: 'toggle-grab', icon: 'play' }],
    });
  }
  if (!active.length) {
    return emptyState({
      iconName: 'grab',
      title: '暂时没有正在抢的课',
      text: '扫描发现符合条件、有余位的讲座后，这里会出现实时提交进度。',
      actions: [{ label: '查看讲座', tone: 'secondary', icon: 'lectures', href: '#/lectures' }],
    });
  }
  return active.map((entry) => {
    const phase = phaseInfo(entry.phase);
    const info = progressInfo(entry);
    const toneClass = phase.tone === 'green' ? 'green' : phase.tone === 'orange' ? 'orange' : 'blue';
    return html`<div class="grab-card">
      <div class="grab-top">
        <div class="grab-main">
          <div class="grab-title">${cleanTitle(entry.title)}</div>
          <div class="grab-meta">
            <span>${entry.level || '未分级'}</span>
            ${entry.remaining != null ? raw(html`<span>剩余 ${entry.remaining} 个名额</span>`) : ''}
            ${entry.class_time ? raw(html`<span>${entry.class_time}</span>`) : ''}
            ${entry.venue ? raw(html`<span>${entry.venue}</span>`) : ''}
          </div>
        </div>
        <div class="grab-side">
          <span class="badge tone-${toneClass}">${phase.label}</span>
          <span class="grab-attempts">${entry.attempts ? `第 ${entry.attempts} 次` : '—'}</span>
        </div>
      </div>
      ${entry.note ? raw(html`<div class="grab-note">${raw(icon('info', 'icon-xs'))}
        <span>${cleanNote(entry.note)}</span></div>`) : ''}
      <div class="grab-progress">
        <div class="progress-label"><span>${info.label}</span><strong>${info.right}</strong></div>
        ${raw(progressBar(info.percent, { tone: info.tone, label: info.label }))}
      </div>
    </div>`;
  }).join('');
}

function skipsHtml(state) {
  const skips = state.skips || [];
  if (!skips.length) {
    return emptyState({
      iconName: 'check',
      title: '没有被跳过的课程',
      text: '当课程因星期、校区、名额、资格或级别上限被跳过时，原因会显示在这里。',
    });
  }
  return skips.slice(0, 5).map((item) => html`<div class="skip-row">
    <div class="skip-text">${item.msg}</div>
    <div class="skip-time">${fmtRelative(item.at)}</div>
  </div>`).join('');
}

function quotasHtml(state) {
  const configured = state.config?.class_level_limit || {};
  const levels = Object.keys(configured);
  if (!levels.length) {
    return emptyState({
      iconName: 'layers',
      title: '不限级别与数量',
      text: '当前 class_level_limit 为空，监控不会按级别限制抢课数量。',
      actions: [{ label: '设置上限', tone: 'tinted', icon: 'settings', href: '#/settings' }],
    });
  }
  return levels.map((level) => {
    const limit = Number(configured[level] || 0);
    const info = state.limits?.[level] || { grabbed: 0, failed: 0 };
    const percent = limit ? Math.min(100, (info.grabbed / limit) * 100) : 0;
    const reached = limit > 0 && info.grabbed >= limit;
    return html`<div class="quota-row">
      <div class="quota-head">
        <span>${level}</span>
        <span class="quota-note"><b>${info.grabbed}</b> / ${limit} 门</span>
      </div>
      ${raw(progressBar(percent, { tone: reached ? 'orange' : 'green', small: true, label: `${level}已抢数量` }))}
      <div class="quota-note" style="margin-top:6px;color:var(--label-2)">
        ${reached ? '已达上限，不会再抢该级别' : `终态失败 ${info.failed || 0} 门`}
      </div>
    </div>`;
  }).join('');
}

function rhythmHtml(state) {
  const cfg = state.config || {};
  const jitter = cfg.poll_jitter || {};
  const rows = [
    ['扫描间隔', `${cfg.poll_interval || 5} 秒`, jitter.enabled ? `+${jitter.min}–${jitter.max} 秒抖动` : '无抖动'],
    ['抢课提交', `${cfg.grab_retry_interval || 0.5} 秒`, '每门课独立循环提交'],
    ['提前准备', `${cfg.grab_prepare_lead_seconds ?? 180} 秒`, '开放前进入抢课流程'],
    ['启动重试', `${cfg.startup_retry_interval || 60} 秒`, '服务端 5xx 时自动重试'],
  ];
  return rows.map(([label, value, note]) => html`<div class="list-row">
    <span class="list-main">
      <span class="list-title">${label}</span>
      <span class="list-sub">${note}</span>
    </span>
    <span class="list-value">${value}</span>
  </div>`).join('');
}

export default {
  async mount(root, ctx) {
    root.innerHTML = pageHtml(ctx.demo);
    const q = (selector) => root.querySelector(selector);
    let state = store.state;
    let destroyed = false;

    const render = () => {
      if (!state || destroyed) return;
      q('[data-strip]').innerHTML = stripHtml(state);
      q('[data-active]').innerHTML = activeHtml(state);
      q('[data-skips]').innerHTML = skipsHtml(state);
      q('[data-quotas]').innerHTML = quotasHtml(state);
      q('[data-rhythm]').innerHTML = rhythmHtml(state);
      q('[data-active-note]').textContent = state.active?.length ? `${state.active.length} 门进行中` : '';
      root.querySelectorAll('[data-toggle-text]').forEach((el) => {
        el.textContent = state.monitor?.running ? '停止监控' : '启动监控';
      });
      const alert = q('[data-alert]');
      const expired = state.session?.valid === false;
      alert.innerHTML = expired ? html`<div class="alert-banner" role="alert">
        ${raw(icon('alert', 'icon-sm'))}
        <span>登录 Cookie 已失效，监控无法继续抢课。重新抓取后重启监控。</span>
        <a class="banner-action" href="#/settings">去设置</a>
      </div>` : '';
    };

    const onClick = (event) => {
      const actionEl = event.target.closest('[data-action]');
      if (!actionEl) return;
      const action = actionEl.dataset.action;
      if (action === 'toggle-grab') {
        event.preventDefault();
        ctx.toggleMonitor(actionEl);
      } else if (action === 'selftest') {
        event.preventDefault();
        openJobSheet(ctx, 'selftest', {
          title: '链路自检',
          subtitle: '检查登录态、人脸与报名相关接口；不会提交报名',
        });
      } else if (action === 'all-skips') {
        event.preventDefault();
        const skips = state.skips || [];
        openSheet({
          title: '全部跳过原因',
          subtitle: '同一原因只保留一条，按发生时间倒序',
          body: skips.length
            ? html`<div class="group">${raw(skips.map((item) => html`
                <div class="skip-row"><div class="skip-text">${item.msg}</div>
                <div class="skip-time">${fmtRelative(item.at)}</div></div>`).join(''))}</div>`
            : emptyState({ iconName: 'check', title: '没有被跳过的课程' }),
          actions: [{ label: '关闭', tone: 'secondary' }],
        });
      }
    };

    root.addEventListener('click', onClick);
    render();

    return {
      update(next) {
        state = next;
        render();
      },
      destroy() {
        destroyed = true;
        root.removeEventListener('click', onClick);
      },
    };
  },
};
