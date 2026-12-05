import { icon } from './icons.js';
import {
  html, raw, fmtClassTime, fmtSignup, serverNow,
  statusInfo, verdictInfo,
} from './format.js';
import { badge, copyText, openSheet, progressBar, toast } from './ui.js';
import * as store from './store.js';

const WEEKDAY_NAMES = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

function effectiveBlockers(row) {
  const list = (row.blockers || []).filter((item) => !['active', 'grabbed'].includes(item.code));
  const probe = row.probe;
  if (probe && ['no', 'closed', 'ineligible'].includes(probe.verdict)
    && !list.some((item) => item.code === 'ineligible')) {
    list.push({ code: 'ineligible', text: probe.message || '无报名资格' });
  }
  return list;
}

export function lectureBadges(row) {
  const status = statusInfo(row.status);
  const parts = [badge(row.level || '未分级', 'outline'), badge(status.label, status.tone)];
  if (row.match?.target) parts.push(badge('符合筛选', 'blue'));
  if (row.grabbed) parts.push(badge('已抢到', 'green'));
  if (row.blockers?.some((item) => item.code === 'active')) parts.push(badge('抢课中', 'blue'));
  if (row.failed) parts.push(badge('曾失败', 'red'));
  if (row.probe) {
    const info = verdictInfo(row.probe.verdict);
    parts.push(badge(info.label, info.tone));
  }
  return parts.join('');
}

function blockersHtml(row) {
  const list = effectiveBlockers(row);
  const active = row.blockers?.some((item) => item.code === 'active');
  const intro = active
    ? html`<div class="blocker is-ok">${raw(icon('bolt', 'icon-sm'))}
      <span>监控正在抢这门课，报名开放后会自动提交；抢到后会发通知。</span></div>`
    : row.grabbed
      ? html`<div class="blocker is-ok">${raw(icon('check', 'icon-sm'))}
        <span>你已经抢到这门课，监控不会重复抢。</span></div>`
      : '';
  if (!list.length) {
    return intro || html`<div class="blocker is-ok">${raw(icon('check', 'icon-sm'))}
      <span>符合自动抢课条件；监控运行时会在开放前自动开始抢课。</span></div>`;
  }
  return intro + list.map((item) => html`<div class="blocker">${raw(icon('alert', 'icon-sm'))}
    <span>${item.text}</span></div>`).join('');
}

function probeHtml(row, probing = false) {
  const probe = row.probe;
  if (probing) {
    return html`<div class="blocker">
      ${raw(icon('shield', 'icon-sm'))}<span>正在向平台探测报名资格…</span>
    </div>`;
  }
  if (!probe) {
    return html`<div class="blocker">
      ${raw(icon('shield', 'icon-sm'))}
      <span>还没有探测报名资格。探测会调用一次「领取凭证码」接口，不会提交报名。</span>
    </div>
    <div style="margin-top:10px">
      <button type="button" class="btn btn-sm btn-tinted" data-action="probe">
        ${raw(icon('shield', 'icon-sm'))}<span>检测报名资格</span>
      </button>
    </div>`;
  }
  const info = verdictInfo(probe.verdict);
  const good = ['ok', 'signed'].includes(probe.verdict);
  return html`<div class="blocker ${good ? 'is-ok' : ''}">
      ${raw(icon(good ? 'check' : 'shield', 'icon-sm'))}
      <span>${probe.message || info.label}
        ${probe.status != null ? raw(html` <span class="t-tertiary">（平台状态 ${probe.status}）</span>`) : ''}
      </span>
    </div>
    <div style="margin-top:10px">
      <button type="button" class="btn btn-sm btn-secondary" data-action="probe">
        ${raw(icon('refresh', 'icon-sm'))}<span>重新检测</span>
      </button>
    </div>`;
}

export function openLectureDetail(ctx, row, { onProbe } = {}) {
  if (!row) return;
  const status = statusInfo(row.status);
  const percent = row.capacity ? Math.round((row.signup_num / row.capacity) * 100) : 0;
  const tone = row.remaining <= 0 ? 'red' : percent >= 90 ? 'orange' : 'green';
  const weekdayName = WEEKDAY_NAMES[(row.weekday || 1) - 1] || '未知';

  const body = html`
    <div class="detail-hero">
      <h3 class="detail-title">${row.title}</h3>
      <div class="detail-badges">${raw(lectureBadges(row))}</div>
    </div>
    <div class="group">
      <div class="list-row">
        <span class="list-leading">${raw(icon('pin'))}</span>
        <span class="list-main"><span class="list-title">地点</span>
          <span class="list-sub">${row.venue || '平台未提供'}</span></span>
      </div>
      <div class="list-row">
        <span class="list-leading">${raw(icon('clock'))}</span>
        <span class="list-main"><span class="list-title">上课时间</span>
          <span class="list-sub">${fmtClassTime(row)}</span></span>
      </div>
      <div class="list-row">
        <span class="list-leading">${raw(icon('calendar'))}</span>
        <span class="list-main"><span class="list-title">报名开放</span>
          <span class="list-sub">${row.signup_ts ? fmtSignup(row.signup_ts, serverNow()) : '平台未提供'}</span></span>
      </div>
      <div class="list-row">
        <span class="list-leading">${raw(icon('layers'))}</span>
        <span class="list-main"><span class="list-title">名额</span>
          <span class="list-sub">${row.signup_num} / ${row.capacity} 已报名 · 剩余 ${row.remaining}</span>
          <div style="margin-top:8px">${raw(progressBar(percent, { tone, small: true, label: '报名人数占比' }))}</div>
        </span>
      </div>
      <div class="list-row">
        <span class="list-leading">${raw(icon('server'))}</span>
        <span class="list-main"><span class="list-title">讲座 ID</span>
          <span class="list-sub mono" style="font-size:11px">${row.uid}</span></span>
        <button type="button" class="list-side" data-action="copy-uid" aria-label="复制讲座 ID">
          ${raw(icon('copy', 'icon-sm'))}
        </button>
      </div>
    </div>
    <div class="detail-block">
      <p class="detail-block-title">自动抢课状态</p>
      <div class="group group-pad" data-blockers>${raw(blockersHtml(row))}</div>
    </div>
    <div class="detail-block">
      <p class="detail-block-title">报名资格</p>
      <div class="group group-pad" data-probe>${raw(probeHtml(row))}</div>
    </div>
    <div class="detail-block">
      <p class="detail-block-title">平台状态</p>
      <div class="group group-pad">
        <dl class="kv">
          <dt>讲座状态</dt><dd>${status.label}</dd>
          <dt>上课星期</dt><dd>${weekdayName}</dd>
          <dt>筛选匹配</dt><dd>星期 ${row.match?.weekday ? '✓' : '—'} · 校区 ${row.match?.campus ? '✓' : '—'} · 级别 ${row.match?.level ? '✓' : '—'}</dd>
        </dl>
      </div>
    </div>`;

  openSheet({
    title: '讲座详情',
    subtitle: `${row.level || '未分级'} · ${status.label}`,
    body,
    actions: [
      { label: '调整筛选条件', tone: 'secondary', onClick: () => ctx.go('settings') },
      { label: '完成', tone: 'primary' },
    ],
    onMount(root) {
      const probeBox = root.querySelector('[data-probe]');
      const blockerBox = root.querySelector('[data-blockers]');
      let probing = false;

      root.querySelector('[data-action="copy-uid"]')?.addEventListener('click', () => {
        copyText(row.uid, '讲座 ID 已复制');
      });

      const bindProbe = () => {
        probeBox.querySelector('[data-action="probe"]')?.addEventListener('click', async () => {
          if (probing) return;
          probing = true;
          probeBox.innerHTML = probeHtml(row, true);
          try {
            const probe = await store.probeLecture(row.uid);
            row.probe = probe;
            probeBox.innerHTML = probeHtml(row);
            blockerBox.innerHTML = blockersHtml(row);
            onProbe?.(row, probe);
            toast(probe.message || '资格检测完成', {
              tone: ['ok', 'signed'].includes(probe.verdict) ? 'success'
                : probe.verdict === 'active' ? 'info' : 'warning',
            });
          } catch (error) {
            toast(error.message, { tone: 'error' });
            probeBox.innerHTML = probeHtml(row);
          } finally {
            probing = false;
            bindProbe();
          }
        });
      };
      bindProbe();
    },
  });
}
