import { icon } from '../icons.js';
import { html, raw, fmtRelative, serverNow, weekdayCN } from '../format.js';
import {
  badge, confirmSheet, emptyState, openSheet, progressBar, toast,
} from '../ui.js';
import * as store from '../store.js';

function parseStamp(text) {
  if (!text) return null;
  const value = String(text).replace(' ', 'T');
  const date = new Date(`${value}+08:00`);
  return Number.isNaN(date.getTime()) ? null : date.getTime() / 1000;
}

function pageHtml(demo) {
  return html`<div class="page" data-page="records">
    <header class="page-head">
      <div class="page-head-main">
        <h1 class="page-title">记录</h1>
        <p class="page-sub">抢到与终态失败会写入 course_status.db；级别限抢按已抢到的记录累计。</p>
      </div>
      <div class="page-actions">
        ${demo ? raw(html`<span class="page-demo-pill">${raw(icon('info', 'icon-xs'))}演示</span>`) : ''}
        <button class="btn btn-sm btn-secondary" type="button" data-action="open-clear">
          ${raw(icon('trash', 'icon-sm'))}<span>清理记录</span>
        </button>
      </div>
    </header>
    <div class="group" data-summary></div>
    <div class="lecture-toolbar" style="margin-top:16px">
      <div class="segmented" role="group" aria-label="记录类型" data-record-filter>
        <button type="button" class="segmented-item is-selected" data-filter="all">全部</button>
        <button type="button" class="segmented-item" data-filter="grabbed">已抢到</button>
        <button type="button" class="segmented-item" data-filter="failed">终态失败</button>
      </div>
      <span class="lecture-meta" style="margin:0 0 0 auto" data-record-count></span>
    </div>
    <div class="group" data-records>
      <div class="skeleton-row"><div class="skeleton" style="height:54px;width:100%"></div></div>
    </div>
    <p class="group-note">删除「已抢到」记录会同时重置对应级别的限抢计数；删除「终态失败」记录后，监控会重新尝试该课程。</p>
  </div>`;
}

export default {
  async mount(root, ctx) {
    root.innerHTML = pageHtml(ctx.demo);
    const q = (selector) => root.querySelector(selector);
    let state = store.state;
    let filter = 'all';
    let records = store.records || [];
    let summary = store.recordsSummary || state?.records || { grabbed: 0, failed: 0, total: 0, by_level: {} };
    let destroyed = false;
    let lastSignature = '';

    const summaryHtml = () => {
      const configured = state?.config?.class_level_limit || {};
      const levels = Object.keys(configured);
      const levelRows = levels.map((level) => {
        const limit = Number(configured[level] || 0);
        const info = state?.limits?.[level] || { grabbed: 0, failed: 0 };
        const percent = limit ? Math.min(100, (info.grabbed / limit) * 100) : 0;
        return html`<div class="quota-row">
          <div class="quota-head"><span>${level}</span>
            <span class="quota-note"><b>${info.grabbed}</b> / ${limit} 门</span></div>
          ${raw(progressBar(percent, {
            tone: limit && info.grabbed >= limit ? 'orange' : 'green',
            small: true,
            label: `${level}已抢记录占比`,
          }))}
        </div>`;
      }).join('');
      return html`<div class="records-summary">
        <p class="records-summary-line">已抢到 <strong>${summary.grabbed || 0}</strong> 门，
          终态失败 <strong>${summary.failed || 0}</strong> 门。</p>
        <p class="t-footnote t-tertiary" style="margin-top:4px">
          级别限抢计数跨次运行累计；到记录页删掉已抢记录即可重置。</p>
      </div>${raw(levelRows)}`;
    };

    const listRows = () => records.filter((row) => {
      if (filter === 'grabbed') return row.grabbed === 1;
      if (filter === 'failed') return row.grabbed === -1;
      return true;
    });

    const render = () => {
      if (destroyed) return;
      q('[data-summary]').innerHTML = summaryHtml();
      q('[data-record-count]').textContent = `${listRows().length} 条记录`;
      const listEl = q('[data-records]');
      const rows = listRows();
      if (!rows.length) {
        listEl.innerHTML = emptyState({
          iconName: 'records',
          title: filter === 'all' ? '还没有抢课记录' : '这个分组还没有记录',
          text: filter === 'all'
            ? '抢到课程或出现终态失败后会写入这里，并用于计算级别限抢。'
            : '切换上方分组查看其他记录。',
        });
        return;
      }
      const signature = `${filter}|${rows.map((row) => `${row.course_uid}:${row.grabbed}:${row.grab_time}`).join(',')}`;
      if (signature === lastSignature) return;
      lastSignature = signature;
      listEl.innerHTML = rows.map((row) => {
        const grabbed = row.grabbed === 1;
        const at = parseStamp(row.grab_time);
        return html`<div class="record-row">
          <span class="dot ${grabbed ? 'is-green' : 'is-red'}" style="margin-top:2px"></span>
          <div class="record-main">
            <div class="record-name">${row.course_name || row.course_uid}</div>
            <div class="record-meta">
              <span>${row.class_level || '未分级'}</span>
              ${row.weekday ? raw(html`<span>${weekdayCN(Number(row.weekday))}</span>`) : ''}
              <span>${row.grab_time || '时间未知'}</span>
              ${at ? raw(html`<span>${fmtRelative(at, serverNow())}</span>`) : ''}
            </div>
          </div>
          <div class="record-side">
            ${raw(badge(grabbed ? '已抢到' : '终态失败', grabbed ? 'green' : 'red'))}
            <button type="button" class="record-delete" data-delete-uid="${row.course_uid}"
              aria-label="删除记录：${row.course_name || row.course_uid}">
              ${raw(icon('trash'))}
            </button>
          </div>
        </div>`;
      }).join('');
    };

    const load = async (silent = false) => {
      try {
        const res = await store.loadRecords();
        records = res.records;
        summary = res.summary;
        lastSignature = '';
        render();
      } catch (error) {
        if (!silent) toast(error.message, { tone: 'error' });
      }
    };

    const deleteOne = async (uid) => {
      const row = records.find((item) => item.course_uid === uid);
      const name = row?.course_name || uid;
      const grabbed = row?.grabbed === 1;
      const ok = await confirmSheet({
        title: '删除这条记录？',
        message: grabbed
          ? `「${name}」将从已抢记录中移除，对应级别的限抢计数会减少，之后监控可能再次抢这门课。`
          : `删除「${name}」的终态失败记录后，监控会在后续扫描中重新尝试这门课。`,
        confirmLabel: '删除记录',
        tone: 'danger',
      });
      if (!ok) return;
      try {
        await store.deleteRecord(uid);
        toast('记录已删除', { tone: 'success' });
        await load(true);
      } catch (error) {
        toast(error.message, { tone: 'error' });
      }
    };

    const openClear = () => {
      const body = html`<div class="group">
        <button type="button" class="list-row" data-clear-scope="grabbed">
          <span class="list-leading">${raw(icon('check'))}</span>
          <span class="list-main"><span class="list-title">清除已抢到记录</span>
            <span class="list-sub">${summary.grabbed || 0} 条 · 会重置级别限抢计数</span></span>
        </button>
        <button type="button" class="list-row" data-clear-scope="failed">
          <span class="list-leading">${raw(icon('alert'))}</span>
          <span class="list-main"><span class="list-title">清除终态失败记录</span>
            <span class="list-sub">${summary.failed || 0} 条 · 监控会重新尝试这些课程</span></span>
        </button>
        <button type="button" class="list-row" data-clear-scope="all">
          <span class="list-leading t-red">${raw(icon('trash'))}</span>
          <span class="list-main"><span class="list-title t-red">清空全部记录</span>
            <span class="list-sub">所有已抢与失败记录都会删除，无法撤销</span></span>
        </button>
      </div>`;
      const close = openSheet({
        title: '清理记录',
        subtitle: '操作前请先停止监控，避免写入冲突',
        body,
        actions: [{ label: '取消', tone: 'secondary' }],
        onMount(wrap) {
          wrap.querySelectorAll('[data-clear-scope]').forEach((button) => {
            button.addEventListener('click', async () => {
              const scope = button.dataset.clearScope;
              const labels = { grabbed: '已抢到记录', failed: '终态失败记录', all: '全部记录' };
              const ok = await confirmSheet({
                title: `清除${labels[scope]}？`,
                message: scope === 'grabbed'
                  ? '清除后级别限抢计数归零，监控可能继续抢同级别的课。'
                  : scope === 'failed'
                    ? '清除后监控会重新尝试这些曾经失败的课程。'
                    : '所有记录都会被删除，此操作无法撤销。',
                confirmLabel: '清除',
                tone: 'danger',
              });
              if (!ok) return;
              try {
                const res = await store.clearRecords(scope);
                close();
                toast(`已清除 ${res.deleted || 0} 条记录`, { tone: 'success' });
                await load(true);
              } catch (error) {
                toast(error.message, { tone: 'error' });
              }
            });
          });
        },
      });
    };

    const onClick = (event) => {
      const filterButton = event.target.closest('[data-filter]');
      if (filterButton) {
        filter = filterButton.dataset.filter;
        root.querySelectorAll('[data-filter]').forEach((el) => {
          el.classList.toggle('is-selected', el.dataset.filter === filter);
        });
        lastSignature = '';
        render();
        return;
      }
      const deleteButton = event.target.closest('[data-delete-uid]');
      if (deleteButton) {
        event.preventDefault();
        deleteOne(deleteButton.dataset.deleteUid);
        return;
      }
      const actionEl = event.target.closest('[data-action]');
      if (actionEl?.dataset.action === 'open-clear') {
        event.preventDefault();
        openClear();
      }
    };

    root.addEventListener('click', onClick);
    const unsubscribe = store.subscribe((type) => {
      if (type === 'records' && !destroyed) {
        records = store.records || records;
        summary = store.recordsSummary || summary;
        lastSignature = '';
        render();
      }
    });
    const timer = setInterval(() => {
      if (!document.hidden) load(true);
    }, 5000);

    render();
    await load(true);

    return {
      update(next) {
        state = next;
        if (next.records) summary = next.records;
        if (!destroyed) render();
      },
      destroy() {
        destroyed = true;
        clearInterval(timer);
        unsubscribe();
        root.removeEventListener('click', onClick);
      },
    };
  },
};
