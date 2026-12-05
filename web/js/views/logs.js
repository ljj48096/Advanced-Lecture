import { icon } from '../icons.js';
import {
  html, raw, cls, fmtRelative, formatBytes, serverNow, debounce,
} from '../format.js';
import { emptyState, switchControl, toast } from '../ui.js';
import * as store from '../store.js';

const LOG_RE = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})\s+\[(\w+)\]\s+(.*)$/;

function pageHtml(demo) {
  return html`<div class="page" data-page="logs">
    <header class="page-head">
      <div class="page-head-main">
        <h1 class="page-title">日志</h1>
        <p class="page-sub">monitor.log 的最近 300 行。日志文件始终是纯文本，不受终端颜色影响。</p>
      </div>
      <div class="page-actions">
        ${demo ? raw(html`<span class="page-demo-pill">${raw(icon('info', 'icon-xs'))}演示</span>`) : ''}
        <button class="btn btn-sm btn-secondary" type="button" data-action="download-logs">
          ${raw(icon('external', 'icon-sm'))}<span>下载</span>
        </button>
        <button class="btn btn-sm btn-secondary" type="button" data-action="refresh-logs">
          ${raw(icon('refresh', 'icon-sm'))}<span>刷新</span>
        </button>
      </div>
    </header>

    <div class="logs-toolbar">
      <div class="segmented" role="group" aria-label="日志级别" data-level-filter>
        <button type="button" class="segmented-item is-selected" data-level="all">全部</button>
        <button type="button" class="segmented-item" data-level="info">信息</button>
        <button type="button" class="segmented-item" data-level="warning">警告</button>
        <button type="button" class="segmented-item" data-level="error">错误</button>
      </div>
      <label class="search">
        ${raw(icon('search'))}
        <input type="search" placeholder="搜索日志内容" aria-label="搜索日志" data-log-search>
      </label>
      <div style="display:flex;align-items:center;gap:8px">
        ${raw(switchControl({ id: 'log-auto', checked: true, label: '自动刷新' }))}
        <span class="t-footnote t-secondary">自动刷新</span>
      </div>
    </div>

    <div class="logs-meta" data-log-meta>正在读取…</div>

    <div class="console" style="margin-top:10px">
      <div class="console-head">
        <span class="dot" data-log-dot></span>
        <span data-log-state>monitor.log</span>
        <span style="margin-left:auto" data-log-count></span>
      </div>
      <div class="console-body" data-log-body>
        <div class="log-empty">正在读取日志…</div>
      </div>
    </div>
  </div>`;
}

function lineTone(level, message) {
  if (level === 'ERROR' || /失败|异常|失效|错误|Traceback/.test(message)) return 'is-error';
  if (level === 'WARNING' || /警告|跳过|已满|限流/.test(message)) return 'is-warning';
  if (/成功|会话有效|✓/.test(message)) return 'is-success';
  if (/DEBUG/.test(message)) return 'is-dim';
  return '';
}

function parseLine(line) {
  const match = LOG_RE.exec(line);
  if (!match) return { time: '', level: '', text: line };
  return { time: match[1].slice(11), date: match[1].slice(5, 10), level: match[2], text: match[3] };
}

export default {
  async mount(root, ctx) {
    root.innerHTML = pageHtml(ctx.demo);
    const q = (selector) => root.querySelector(selector);
    let destroyed = false;
    let level = 'all';
    let query = '';
    let autoRefresh = true;
    let lines = [];
    let meta = null;
    let loading = false;

    const filteredLines = () => lines.filter((line) => {
      const parsed = parseLine(line);
      if (level === 'info' && parsed.level && parsed.level !== 'INFO') return false;
      if (level === 'warning' && parsed.level !== 'WARNING') return false;
      if (level === 'error' && parsed.level !== 'ERROR') return false;
      if (query && !line.toLowerCase().includes(query.toLowerCase())) return false;
      return true;
    });

    const render = () => {
      if (destroyed) return;
      const body = q('[data-log-body]');
      const nearBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 80;
      const rows = filteredLines();
      q('[data-log-count]').textContent = `${rows.length} 行`;
      q('[data-level-filter]').querySelectorAll('[data-level]').forEach((el) => {
        el.classList.toggle('is-selected', el.dataset.level === level);
      });
      if (!lines.length) {
        body.innerHTML = emptyState({
          iconName: 'logs',
          title: '还没有日志',
          text: '启动监控后会写入 monitor.log；抢课进度与跳过原因都可以在这里查到。',
        });
      } else if (!rows.length) {
        body.innerHTML = emptyState({
          iconName: 'search',
          title: '没有匹配的日志行',
          text: '试试换一个级别或清除搜索词。',
        });
      } else {
        body.innerHTML = rows.map((line) => {
          const parsed = parseLine(line);
          const tone = lineTone(parsed.level, parsed.text);
          return html`<div class="${cls('log-line', tone)}">
            <span class="log-time" title="${parsed.date || ''}">${parsed.time || ''}</span>
            <span class="log-text">${parsed.text}</span>
          </div>`;
        }).join('');
      }
      if (autoRefresh && nearBottom) body.scrollTop = body.scrollHeight;
      if (meta) {
        q('[data-log-meta]').innerHTML = meta.exists
          ? html`${formatBytes(meta.size)} · 更新于 ${fmtRelative(meta.mtime, serverNow())}
             ${meta.truncated ? raw(html`· <span class="t-tertiary">已截取末尾</span>`) : ''}`
          : 'monitor.log 还没有生成';
        q('[data-log-state]').textContent = meta.exists ? 'monitor.log' : 'monitor.log · 未生成';
        q('[data-log-dot]').className = cls('dot', meta.exists ? 'is-green' : 'is-gray');
      }
    };

    const load = async (silent = false) => {
      if (loading) return;
      loading = true;
      try {
        const res = await store.loadLogs(300);
        lines = res.lines || [];
        meta = res;
        render();
      } catch (error) {
        if (!silent) toast(error.message, { tone: 'error' });
        q('[data-log-meta]').textContent = '读取日志失败';
      } finally {
        loading = false;
      }
    };

    const download = () => {
      const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'monitor.log';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast('日志已开始下载', { tone: 'success' });
    };

    const onClick = (event) => {
      const levelButton = event.target.closest('[data-level]');
      if (levelButton) {
        level = levelButton.dataset.level;
        render();
        return;
      }
      const actionEl = event.target.closest('[data-action]');
      if (!actionEl) return;
      const action = actionEl.dataset.action;
      if (action === 'refresh-logs') {
        event.preventDefault();
        actionEl.classList.add('is-busy');
        load();
        setTimeout(() => actionEl.classList.remove('is-busy'), 500);
      } else if (action === 'download-logs') {
        event.preventDefault();
        download();
      }
    };

    const onSearch = debounce((event) => {
      query = event.target.value;
      render();
    }, 160);

    root.addEventListener('click', onClick);
    q('[data-log-search]')?.addEventListener('input', onSearch);
    q('#log-auto')?.addEventListener('change', (event) => {
      autoRefresh = event.target.checked;
      if (autoRefresh) {
        const body = q('[data-log-body]');
        body.scrollTop = body.scrollHeight;
      }
    });

    const timer = setInterval(() => {
      if (!document.hidden && autoRefresh) load(true);
    }, 3000);

    await load();
    render();

    return {
      update() {},
      destroy() {
        destroyed = true;
        clearInterval(timer);
        root.removeEventListener('click', onClick);
        q('[data-log-search]')?.removeEventListener('input', onSearch);
      },
    };
  },
};
