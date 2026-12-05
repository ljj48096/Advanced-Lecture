import { html, cls } from './format.js';
import { openSheet, toast } from './ui.js';
import * as store from './store.js';

function lineTone(line) {
  if (/\[FAIL\]/.test(line) || /Traceback|错误|失败/.test(line)) return 'is-error';
  if (/\[SKIP\]/.test(line) || /跳过|警告/.test(line)) return 'is-warning';
  if (/\[OK\]/.test(line) || /全部通过|结论:/.test(line)) return 'is-success';
  return '';
}

function outputHtml(lines) {
  if (!lines || !lines.length) {
    return '<div class="log-empty">正在执行…</div>';
  }
  return lines.map((line) => html`<div class="${cls('log-line', lineTone(line))}">
    <span class="log-text">${line}</span></div>`).join('');
}

export function openJobSheet(ctx, kind, {
  title = kind === 'selftest' ? '链路自检' : '测试通知',
  subtitle = '',
  message = '',
} = {}) {
  let closed = false;
  let currentJob = null;
  const body = html`
    <div class="job-panel">
      <div class="job-status" data-job-status>
        <span class="dot is-orange"></span><span>正在启动…</span>
      </div>
      <div class="job-console" data-job-output>
        <div class="log-empty">正在执行…</div>
      </div>
    </div>`;

  openSheet({
    title,
    subtitle,
    body,
    actions: [{ label: '关闭', tone: 'secondary' }],
    onClose: () => { closed = true; },
    onMount(root) {
      const statusEl = root.querySelector('[data-job-status]');
      const outputEl = root.querySelector('[data-job-output]');
      const render = (job) => {
        if (closed) return;
        currentJob = job;
        const running = job.status === 'running';
        const ok = job.status === 'success';
        statusEl.innerHTML = html`
          <span class="${cls('dot', running ? 'is-orange' : ok ? 'is-green' : 'is-red')}"></span>
          <span>${running ? '正在执行…' : ok ? '执行完成' : '执行结束，存在失败项'}</span>`;
        outputEl.innerHTML = outputHtml(job.output || []);
        outputEl.scrollTop = outputEl.scrollHeight;
      };
      store.runJob(kind, message, render)
        .then((job) => {
          if (closed) return;
          render(job);
          if (kind === 'notify' && job.status === 'success') {
            ctx.toast('测试消息已发出，请到飞书或邮箱确认', { tone: 'success' });
          }
          if (kind === 'selftest' && job.status === 'success') {
            ctx.toast('自检通过，链路正常', { tone: 'success' });
            store.refreshState({ silent: true });
          }
          if (job.status === 'failed' && kind === 'notify') {
            ctx.toast('测试通知发送失败，请查看下方输出', { tone: 'error' });
          }
        })
        .catch((error) => {
          if (closed) return;
          statusEl.innerHTML = html`<span class="dot is-red"></span><span>执行失败</span>`;
          outputEl.innerHTML = html`<div class="log-line is-error"><span class="log-text">${error.message}</span></div>`;
          toast(error.message, { tone: 'error' });
        });
    },
  });
}

export { outputHtml, lineTone };
