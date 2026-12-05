import { icon } from '../icons.js';
import {
  html, raw, cls, fmtRelative, fmtSignup, fmtTime, fmtDuration,
  fmtFullDate, weekdayCN, dateKey, dayLabel, cleanNote, serverNow,
  phaseInfo,
} from '../format.js';
import { emptyState, openSheet, progressBar, toast } from '../ui.js';
import * as store from '../store.js';
import { openJobSheet } from '../job-ui.js';
import { openLectureDetail } from '../lecture-detail.js';

function jitterText(cfg) {
  const jitter = cfg?.poll_jitter;
  if (!jitter?.enabled) return '无抖动';
  return `+${jitter.min}–${jitter.max}s 抖动`;
}

function cleanTitle(title) {
  return String(title || '').replace(/^\[[^\]]*\]\s*/, '');
}

function pageHtml(demo) {
  return html`<div class="page" data-page="overview">
    <header class="page-head">
      <div class="page-head-main">
        <h1 class="page-title">概览</h1>
        <p class="page-sub" data-sub>正在读取监控状态…</p>
      </div>
      <div class="page-actions">
        ${demo ? raw(html`<span class="page-demo-pill">${raw(icon('info', 'icon-xs'))}演示</span>`) : ''}
        <button class="btn btn-sm btn-secondary" type="button" data-action="refresh-overview">
          ${raw(icon('refresh', 'icon-sm'))}<span>刷新</span>
        </button>
      </div>
    </header>

    <div data-setup></div>

    <div class="overview-grid">
      <div>
        <div data-hero></div>

        <section class="section">
          <div class="section-head">
            <h2>本轮扫描</h2>
            <span class="section-note" data-scan-note></span>
            <a class="section-action" href="#/lectures">讲座大厅</a>
          </div>
          <div class="group" data-scan>
            <div class="skeleton-row"><div class="skeleton" style="height:52px;width:100%"></div></div>
          </div>
        </section>

        <section class="section">
          <div class="section-head">
            <h2>正在抢课</h2>
            <span class="section-note" data-active-note></span>
            <a class="section-action" href="#/grab">抢课现场</a>
          </div>
          <div class="group" data-active>
            <div class="skeleton-row"><div class="skeleton" style="height:64px;width:100%"></div></div>
          </div>
        </section>
      </div>

      <aside class="overview-rail">
        <section class="section">
          <div class="section-head">
            <h2>报名时间线</h2>
            <span class="section-note">按开放时间</span>
          </div>
          <div class="group" data-timeline>
            <div class="skeleton-row"><div class="skeleton" style="height:120px;width:100%"></div></div>
          </div>
        </section>

        <section class="section">
          <div class="section-head">
            <h2>最近动态</h2>
            <a class="section-action" href="#/logs">日志</a>
          </div>
          <div class="group" data-activity></div>
        </section>
      </aside>
    </div>
  </div>`;
}

function heroHtml(state) {
  const running = Boolean(state.monitor?.running);
  const phase = state.monitor?.phase || 'stopped';
  const error = state.monitor?.error || '';
  const external = Boolean(state.monitor?.external);
  const session = state.session || {};
  const cfg = state.config || {};
  const scan = state.scan;
  const phaseClass = !running ? (error ? 'error' : 'stopped') : (phase === 'starting' ? 'starting' : 'running');

  let title = '监控已停止';
  let sub = '启动后按筛选条件自动扫描，到点自动抢课。';
  if (running && phase === 'starting') {
    title = '正在启动监控';
    sub = '正在校验登录态、人脸采集与服务器时钟…';
  } else if (running) {
    title = external ? '监控由外部终端运行' : '监控运行中';
    sub = `${external ? `PID ${state.monitor.pid || '未知'} · ` : ''}已运行 ${fmtDuration(state.monitor.uptime)}` +
      ` · ${scan ? `最近扫描 ${fmtRelative(scan.at)}` : '等待第一次扫描'}`;
  } else if (error) {
    title = '监控启动失败';
    sub = error;
  } else if (!state.setup?.session) {
    sub = '还没有配置登录 Cookie，先在「设置」里完成配置。';
  }

  const sessionLabel = session.valid === true ? '有效' : session.valid === false ? '已过期' : '待验证';
  const faceLabel = session.face === true ? '已完成' : session.face === false ? '未完成' : '待验证';
  const offset = Number(session.offset || 0);

  const needsSetup = !state.setup?.session;
  const startLabel = running ? '停止监控' : needsSetup ? '配置登录 Cookie' : '启动监控';
  return html`<section class="monitor-hero" data-phase="${phaseClass}">
    <div class="hero-main">
      <div class="hero-copy">
        <h2 class="hero-title"><span class="hero-dot" aria-hidden="true"></span>${title}</h2>
        <p class="hero-sub">${sub}</p>
        ${error ? raw(html`<div class="hero-error">
          ${raw(icon('alert', 'icon-sm'))}
          <span>${error}</span>
          <button class="banner-action" type="button" data-action="show-output">启动输出</button>
        </div>`) : ''}
      </div>
      <div class="hero-actions">
        <button class="btn ${running ? 'btn-secondary' : 'btn-primary'}" type="button"
          data-action="${!running && needsSetup ? 'setup-cookie' : 'toggle-hero'}"
          ${external ? 'disabled title="由其他终端启动，请到原终端停止"' : ''}>
          ${raw(icon(!running && needsSetup ? 'settings' : running ? 'stop' : 'play'))}<span>${startLabel}</span>
        </button>
        ${!running && !needsSetup ? raw(html`<button class="btn btn-tinted" type="button" data-action="selftest">
          ${raw(icon('shield'))}<span>自检</span></button>`) : ''}
      </div>
    </div>
    <div class="hero-meta">
      <span>扫描 <b>${cfg.poll_interval || 5}s</b> ${jitterText(cfg)}</span>
      <span>提交 <b>${cfg.grab_retry_interval || 0.5}s</b></span>
      <span>校时 <b>${session.valid ? `${offset >= 0 ? '+' : ''}${offset.toFixed(3)}s` : '—'}</b></span>
      <span>登录态 <b class="${session.valid === false ? 't-red' : session.valid ? 't-green' : ''}">${sessionLabel}</b></span>
      <span>人脸 <b class="${session.face === false ? 't-red' : session.face ? 't-green' : ''}">${faceLabel}</b></span>
    </div>
  </section>`;
}

function setupHtml(state) {
  const session = Boolean(state.config?.session_configured);
  const notify = Boolean(state.config?.notify?.feishu || state.config?.notify?.email);
  const selftest = state.setup?.selftest;
  const running = Boolean(state.monitor?.running);
  const done = [session, notify, selftest === 'success', running];
  const steps = [
    ['配置登录 Cookie', '在手机上通过微信抓取；抓包脚本会自动写入 config.json。', session, 'setup-cookie', '去配置'],
    ['填写通知渠道', '飞书机器人优先，邮件兜底；不配置也能抢，只是收不到提醒。', notify, 'setup-notify', '去填写'],
    ['运行链路自检', '检查会话、人脸、详情、领码等接口是否可用，不会真的报名。', selftest === 'success', 'selftest', '运行自检'],
    ['启动监控', '保持电脑不休眠、终端窗口常开；到点自动抢课。', running, 'toggle-hero', '启动'],
  ];
  return html`<section class="setup-card">
    <div class="setup-head">
      <div style="flex:1">
        <h2 class="setup-title">先把监控跑起来</h2>
        <p class="setup-desc">登录 Cookie 是必需的；通知渠道可选，但抢到后能第一时间提醒你。</p>
      </div>
      <span class="page-demo-pill" style="display:none"></span>
    </div>
    <p class="group-note" style="margin: 2px 0 0">还没有 Cookie？
      <button type="button" class="section-action" data-action="enter-demo">用演示数据预览界面</button></p>
    <div class="setup-steps">
      ${raw(steps.map(([title, desc, isDone, action, actionLabel], index) => html`
        <div class="${cls('setup-step', isDone && 'is-done')}">
          <span class="setup-check">${raw(icon('check', 'icon-xs'))}</span>
          <span class="setup-step-main">
            <span class="setup-step-title">${title}</span>
            <span class="setup-step-desc">${isDone ? '已完成' : desc}</span>
          </span>
          <span class="setup-step-side">
            ${!isDone && (session || index <= 1) ? raw(html`
              <button class="btn btn-sm ${index === 3 ? 'btn-primary' : 'btn-tinted'}" type="button"
                data-action="${action}">${actionLabel}</button>`) : ''}
          </span>
        </div>`).join(''))}
    </div>
  </section>`;
}

function scanHtml(state) {
  const scan = state.scan;
  const running = Boolean(state.monitor?.running);
  if (!scan) {
    return emptyState({
      iconName: 'grab',
      title: running ? '等待第一次扫描' : '监控还没有开始扫描',
      text: running
        ? '扫描完成后会列出候选课程与过滤数量。'
        : `启动后每 ${state.config?.poll_interval || 5} 秒扫描一次讲座列表。`,
    });
  }
  const counts = scan.counts || {};
  const available = Number(counts[1] || 0);
  const upcoming = Number(counts[3] || 0);
  const full = Number(counts[2] || 0);
  const filtered = Number(scan.filtered_cond || 0) + Number(scan.filtered_elig || 0);
  const total = available + upcoming + full + filtered;
  const segments = [
    { key: 'available', value: available, label: '有余位', cls: 'is-available', color: 'var(--viz-available)' },
    { key: 'upcoming', value: upcoming, label: '未开启', cls: 'is-upcoming', color: 'var(--viz-upcoming)' },
    { key: 'full', value: full, label: '已报满', cls: 'is-full', color: 'var(--viz-full)' },
    { key: 'filtered', value: filtered, label: '已过滤', cls: 'is-filtered', color: 'var(--viz-filtered)' },
  ];
  const sentence = `本轮有 <strong>${scan.candidates}</strong> 门进入抢课候选；` +
    `<strong>${available}</strong> 门有余位，<strong>${upcoming}</strong> 门未开放。`;
  return html`<div class="scan-card">
    <div class="scan-head">
      <span class="${cls('dot', running ? 'is-green' : 'is-gray')}"></span>
      <h3>${running ? '扫描中' : '上次扫描结果'}</h3>
      <span class="scan-time">${fmtRelative(scan.at)}</span>
    </div>
    <p class="scan-sentence">${raw(sentence)}</p>
    ${total > 0 ? raw(html`<div class="dist" role="img"
      aria-label="讲座分布：有余位 ${available} 门，未开启 ${upcoming} 门，已报满 ${full} 门，已过滤 ${filtered} 门">
      ${raw(segments.filter((s) => s.value > 0).map((s) => html`
        <span class="${cls('dist-seg', s.cls)}" style="flex:${s.value} 1 0"
          tabindex="0" data-tip="${s.label} ${s.value} 门" aria-label="${s.label} ${s.value} 门"></span>`).join(''))}
    </div>`) : ''}
    <div class="legend">
      ${raw(segments.map((s) => html`<span class="legend-item">
        <span class="legend-dot" style="background:${s.color}"></span>${s.label}
        <span class="legend-value">${s.value}</span></span>`).join(''))}
    </div>
    <div class="scan-foot">
      <span>可抢候选 <b>${scan.candidates}</b></span>
      <span>条件过滤 <b>${scan.filtered_cond}</b></span>
      <span>无资格 <b>${scan.filtered_elig}</b></span>
      <span>抢课中 <b>${scan.active}</b></span>
    </div>
  </div>`;
}

function activeProgress(entry) {
  const now = serverNow();
  if (entry.phase === 'waiting') {
    const open = Number(entry.open_ts || 0);
    const start = Number(entry.started_at || now);
    const total = Math.max(1, open - start);
    const percent = open > start ? Math.max(0, Math.min(100, ((now - start) / total) * 100)) : 100;
    const remain = Math.max(0, open - now);
    return {
      percent,
      tone: 'blue',
      label: open ? `距开放 ${fmtDuration(remain)}` : '等待报名开放',
      right: '凭证码已就绪',
    };
  }
  if (entry.phase === 'confirming') {
    return {
      percent: 100,
      tone: 'orange',
      label: '等待平台确认结果（最多 100 秒）',
      right: `${entry.attempts || 0} 次提交`,
    };
  }
  const elapsed = Math.max(0, now - Number(entry.started_at || now));
  return {
    percent: Math.min(100, (elapsed / 180) * 100),
    tone: 'green',
    label: `本轮 ${fmtDuration(elapsed)} / 03:00`,
    right: `${entry.attempts || 0} 次提交`,
  };
}

function activeHtml(state) {
  const running = Boolean(state.monitor?.running);
  const active = Array.isArray(state.active) ? state.active : [];
  if (!running) {
    return emptyState({
      iconName: 'play',
      title: '监控未运行',
      text: '启动后会自动扫描候选讲座，并在开放前进入抢课。',
      actions: [{ label: '配置登录 Cookie', tone: 'primary', action: 'setup-cookie', icon: 'settings' }],
    });
  }
  if (!active.length) {
    return emptyState({
      iconName: 'grab',
      title: '当前没有正在抢的课',
      text: '下一轮扫描发现符合条件、有余位的讲座后，会自动开始抢课。',
      actions: [{ label: '查看讲座', tone: 'secondary', icon: 'lectures', href: '#/lectures' }],
    });
  }
  return active.map((entry) => {
    const phase = phaseInfo(entry.phase);
    const progress = activeProgress(entry);
    return html`<div class="grab-card">
      <div class="grab-top">
        <div class="grab-main">
          <div class="grab-title">${cleanTitle(entry.title)}</div>
          <div class="grab-meta">
            <span>${entry.level || '未分级'}</span>
            ${entry.remaining != null ? raw(html`<span>剩余 ${entry.remaining} 个名额</span>`) : ''}
            ${entry.class_time ? raw(html`<span>${entry.class_time}</span>`) : ''}
          </div>
        </div>
        <div class="grab-side">
          <span class="badge tone-${phase.tone === 'blue' ? 'blue' : phase.tone === 'green' ? 'green' : 'orange'}">${phase.label}</span>
          <span class="grab-attempts">${entry.attempts ? `第 ${entry.attempts} 次` : '—'}</span>
        </div>
      </div>
      ${entry.note ? raw(html`<div class="grab-note">${raw(icon('info', 'icon-xs'))}<span>${cleanNote(entry.note)}</span></div>`) : ''}
      <div class="grab-progress">
        <div class="progress-label"><span>${progress.label}</span><strong>${progress.right}</strong></div>
        ${raw(progressBar(progress.percent, { tone: progress.tone, small: true, label: progress.label }))}
      </div>
    </div>`;
  }).join('');
}

function timelineHtml(state) {
  const session = Boolean(state.config?.session_configured);
  if (!session) {
    return emptyState({
      iconName: 'calendar',
      title: '还没有登录 Cookie',
      text: '配置后可以在这里看到目标讲座的报名开放时间线。',
      actions: [{ label: '去配置', tone: 'tinted', icon: 'settings', href: '#/settings' }],
    });
  }
  if (store.lecturesError) {
    return emptyState({
      iconName: 'alert',
      title: '读取讲座时间线失败',
      text: store.lecturesError.message,
      actions: [
        { label: '重试', tone: 'secondary', action: 'retry-timeline', icon: 'refresh' },
        ...(store.demo ? [] : [{ label: '看看演示', tone: 'tinted', action: 'enter-demo' }]),
      ],
    });
  }
  if (!store.lectures) {
    return html`<div style="padding:6px 0">
      ${raw(Array.from({ length: 4 }, () => html`<div class="skeleton-row">
        <div class="skeleton" style="width:36px;height:10px"></div>
        <div class="skeleton-lines"><div class="skeleton" style="width:70%;height:12px"></div>
        <div class="skeleton" style="width:44%;height:9px"></div></div></div>`).join(''))}
    </div>`;
  }
  const now = serverNow();
  const activeIds = new Set((state.active || []).map((entry) => entry.uid));
  const rows = (store.lectures.rows || [])
    .filter((row) => row.signup_ts && row.match?.target && row.status !== 4
      && row.signup_ts >= now - 6 * 3600 && row.signup_ts <= now + 7 * 86400)
    .sort((a, b) => a.signup_ts - b.signup_ts)
    .slice(0, 9);
  if (!rows.length) {
    return emptyState({
      iconName: 'calendar',
      title: '没有即将开放的讲座',
      text: '当前筛选条件下没有未来 7 天的目标讲座，可以放宽校区、星期或级别。',
      actions: [
        { label: '调整筛选', tone: 'tinted', icon: 'settings', href: '#/settings' },
        { label: '全部讲座', tone: 'secondary', icon: 'lectures', href: '#/lectures' },
      ],
    });
  }
  const groups = new Map();
  for (const row of rows) {
    const key = dateKey(row.signup_ts);
    if (!groups.has(key)) groups.set(key, { rows: [], day: dayLabel(row.signup_ts, now) });
    groups.get(key).rows.push(row);
  }
  const todayKey = dateKey(now);
  return html`<div class="timeline">
    ${raw([...groups.entries()].map(([key, group]) => {
      const items = group.rows.map((row) => {
        const isActive = activeIds.has(row.uid);
        const opened = row.signup_ts <= now;
        const diff = row.signup_ts - now;
        const itemState = isActive ? 'active' : opened ? 'open' : diff <= 3600 ? 'soon' : '';
        return html`<button type="button" class="timeline-item" data-state="${itemState}"
          data-open-lecture="${row.uid}">
          <span class="timeline-time">${fmtTime(row.signup_ts)}</span>
          <span class="timeline-rail"><span class="timeline-node"></span></span>
          <span>
            <span class="timeline-title">${row.title}</span>
            <span class="timeline-meta">
              <span>${row.level || '未分级'}</span>
              <span>${fmtSignup(row.signup_ts, now)}</span>
              <span>剩 ${row.remaining} 名</span>
            </span>
          </span>
        </button>`;
      });
      let nowMarker = '';
      if (key === todayKey) {
        const insertAt = group.rows.findIndex((row) => row.signup_ts > now);
        const marker = html`<div class="timeline-now">现在 ${fmtTime(now)}</div>`;
        if (insertAt < 0) nowMarker = { at: items.length, html: marker };
        else nowMarker = { at: insertAt, html: marker };
      }
      if (nowMarker) items.splice(nowMarker.at, 0, nowMarker.html);
      return html`<div class="timeline-day">${group.day}</div>${raw(items.join(''))}`;
    }).join(''))}
  </div>`;
}

function activityHtml(state) {
  const activity = Array.isArray(state.activity) ? state.activity.slice(0, 7) : [];
  if (!activity.length) {
    return emptyState({
      iconName: 'notify',
      title: '还没有动态',
      text: '抢课成功、失败、跳过与通知结果都会显示在这里。',
    });
  }
  return activity.map((item) => html`<div class="activity-row" data-kind="${item.kind || 'info'}">
    <span class="activity-dot"></span>
    <span class="activity-main">
      <span class="activity-title">${item.title}</span>
      ${item.detail ? raw(html`<span class="activity-detail">${item.detail}</span>`) : ''}
    </span>
    <span class="activity-time">${fmtRelative(item.at)}</span>
  </div>`).join('');
}

export default {
  async mount(root, ctx) {
    root.innerHTML = pageHtml(ctx.demo);
    const q = (selector) => root.querySelector(selector);
    let state = store.state;
    let destroyed = false;
    let timelineSig = '';

    const renderSetup = () => {
      const show = state && (!state.config?.exists || !state.setup?.session);
      const box = q('[data-setup]');
      box.innerHTML = show ? setupHtml(state) : '';
      box.style.display = show ? '' : 'none';
    };

    const renderTimeline = (force = false) => {
      if (destroyed) return;
      const rows = store.lectures?.rows || [];
      const activeIds = (state?.active || []).map((entry) => entry.uid).join(',');
      const minute = Math.floor(serverNow() / 60);
      const sig = `${rows.map((r) => `${r.uid}:${r.signup_ts}:${r.status}`).join('|')}|${activeIds}|${minute}|${store.lecturesError?.message || ''}|${store.lectures ? '1' : '0'}`;
      if (!force && sig === timelineSig) return;
      timelineSig = sig;
      q('[data-timeline]').innerHTML = timelineHtml(state);
    };

    const renderAll = () => {
      if (!state || destroyed) return;
      const now = serverNow();
      q('[data-sub]').textContent =
        `${fmtFullDate(now)} ${weekdayCN(now)} · 服务器校时 ` +
        `${(state.session?.valid ? state.session.offset : 0) >= 0 ? '+' : ''}` +
        `${Number(state.session?.offset || 0).toFixed(3)}s`;
      q('[data-hero]').innerHTML = heroHtml(state);
      q('[data-scan]').innerHTML = scanHtml(state);
      q('[data-active]').innerHTML = activeHtml(state);
      const scanNote = state.scan ? fmtRelative(state.scan.at) : (state.monitor?.running ? '等待扫描' : '');
      q('[data-scan-note]').textContent = scanNote;
      q('[data-active-note]').textContent = state.active?.length
        ? `${state.active.length} 门进行中` : '';
      q('[data-activity]').innerHTML = activityHtml(state);
      renderSetup();
      renderTimeline();
    };

    const openTimelineLecture = (uid) => {
      const row = store.lectures?.rows?.find((item) => item.uid === uid);
      if (!row) return;
      openLectureDetail(ctx, row, {
        onProbe: () => {
          timelineSig = '';
          renderTimeline(true);
        },
      });
    };

    const onClick = async (event) => {
      const lectureButton = event.target.closest('[data-open-lecture]');
      if (lectureButton) {
        openTimelineLecture(lectureButton.dataset.openLecture);
        return;
      }
      const actionEl = event.target.closest('[data-action]');
      if (!actionEl) return;
      const action = actionEl.dataset.action;
      if (action === 'toggle-hero' || action === 'toggle-monitor') {
        event.preventDefault();
        ctx.toggleMonitor(actionEl);
      } else if (action === 'selftest') {
        event.preventDefault();
        openJobSheet(ctx, 'selftest', {
          title: '链路自检',
          subtitle: '检查会话、人脸与抢课相关接口，不会提交报名',
        });
      } else if (action === 'show-output') {
        event.preventDefault();
        const lines = state.monitor?.output_tail || [];
        openSheet({
          title: '监控启动输出',
          subtitle: '最近 20 行终端输出',
          body: lines.length
            ? html`<div class="job-console">${raw(lines.map((line) => html`
                <div class="log-line"><span class="log-text">${line}</span></div>`).join(''))}</div>`
            : '<p class="t-body t-secondary" style="padding:8px 0">没有可显示的启动输出。</p>',
          actions: [{ label: '关闭', tone: 'secondary' }],
        });
      } else if (action === 'setup-cookie') {
        ctx.go('settings');
      } else if (action === 'setup-notify') {
        ctx.go('notify');
      } else if (action === 'retry-timeline') {
        event.preventDefault();
        try {
          await store.loadLectures({ force: true });
        } catch (error) {
          toast(error.message, { tone: 'error' });
        }
        timelineSig = '';
        renderTimeline(true);
      } else if (action === 'enter-demo') {
        event.preventDefault();
        store.enterDemo();
      } else if (action === 'refresh-overview') {
        event.preventDefault();
        actionEl.classList.add('is-busy');
        try {
          await Promise.all([
            store.refreshState({ silent: true }),
            store.loadLectures({ force: true }).catch(() => null),
          ]);
          timelineSig = '';
          renderAll();
          toast('已刷新', { tone: 'success', duration: 1500 });
        } finally {
          actionEl.classList.remove('is-busy');
        }
      }
    };

    root.addEventListener('click', onClick);

    renderAll();
    if (state?.config?.session_configured) {
      store.loadLectures()
        .then(() => {
          timelineSig = '';
          renderTimeline(true);
        })
        .catch(() => {
          timelineSig = '';
          renderTimeline(true);
        });
    }

    return {
      update(next) {
        state = next;
        renderAll();
      },
      destroy() {
        destroyed = true;
        root.removeEventListener('click', onClick);
      },
    };
  },
};
