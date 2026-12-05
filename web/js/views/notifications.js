import { icon } from '../icons.js';
import { html, raw, fmtRelative, serverNow } from '../format.js';
import {
  badge, confirmSheet, toast,
} from '../ui.js';
import * as store from '../store.js';
import { openJobSheet } from '../job-ui.js';

function pageHtml(demo) {
  return html`<div class="page" data-page="notify">
    <header class="page-head">
      <div class="page-head-main">
        <h1 class="page-title">通知</h1>
        <p class="page-sub">只有抢课成功才发送；飞书机器人优先，邮件作为兜底。两个通道都失败时终端会醒目提示。</p>
      </div>
      <div class="page-actions">
        ${demo ? raw(html`<span class="page-demo-pill">${raw(icon('info', 'icon-xs'))}演示</span>`) : ''}
        <button class="btn btn-sm btn-tinted" type="button" data-action="test-notify">
          ${raw(icon('send', 'icon-sm'))}<span>发送测试</span>
        </button>
      </div>
    </header>

    <div class="group" data-status-group>
      <div class="list-row"><span class="list-leading">${raw(icon('send'))}</span>
        <span class="list-main"><span class="list-title">通道状态</span>
          <span class="list-sub">正在读取配置…</span></span></div>
    </div>

    <div data-form>
      <div class="group" style="margin-top:16px">
        <div class="skeleton-row"><div class="skeleton" style="height:120px;width:100%"></div></div>
      </div>
    </div>

    <div data-savebar></div>
    <p class="group-note">飞书 webhook 走 HTTPS 443，通常不受校园网关影响；SMTP 可能被拦截，仅作备用。</p>
  </div>`;
}

function formHtml(config) {
  const feishu = config.feishu || {};
  const email = config.email || {};
  return html`<div class="grid-2" style="margin-top:16px">
    <div class="group">
      <div class="form-row" style="min-height:48px">
        <span class="form-label"><strong>飞书机器人</strong>
          <small>推荐通道；消息以「高等讲堂」开头</small></span>
        <span data-feishu-status></span>
      </div>
      <div class="form-block">
        <p class="field-label">Webhook 地址</p>
        <div class="input-wrap">
          ${raw(icon('link', 'icon-sm'))}
          <input type="password" autocomplete="off" spellcheck="false" data-field="feishu-webhook"
            placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/..." value="${feishu.webhook || ''}">
          <button type="button" class="secret-toggle" data-reveal="feishu-webhook" aria-label="显示或隐藏 Webhook">
            ${raw(icon('eye', 'icon-sm'))}</button>
        </div>
        <p class="form-help">群设置 → 群机器人 → 添加自定义机器人 → 复制 Webhook。</p>
      </div>
      <div class="form-block">
        <p class="field-label">签名密钥（可选）</p>
        <div class="input-wrap">
          ${raw(icon('shield', 'icon-sm'))}
          <input type="password" autocomplete="off" spellcheck="false" data-field="feishu-secret"
            placeholder="机器人安全设置选了「签名校验」才需要" value="${feishu.secret || ''}">
          <button type="button" class="secret-toggle" data-reveal="feishu-secret" aria-label="显示或隐藏签名密钥">
            ${raw(icon('eye', 'icon-sm'))}</button>
        </div>
        <p class="form-help">关键词安全设置最省事：关键词填「高等讲堂」。</p>
      </div>
      <div class="group-foot">
        飞书返回 <span class="mono">19024</span> 通常是关键词不匹配；
        <span class="mono">19021</span> 是签名密钥错误。
      </div>
    </div>

    <div class="group">
      <div class="form-row" style="min-height:48px">
        <span class="form-label"><strong>邮件兜底</strong>
          <small>公司/校园网可能拦截出站 SMTP</small></span>
        <span data-email-status></span>
      </div>
      <div class="form-block">
        <p class="field-label">SMTP 服务器与端口</p>
        <div style="display:flex;gap:8px">
          <div class="input-wrap" style="flex:1">
            ${raw(icon('server', 'icon-sm'))}
            <input type="text" autocomplete="off" spellcheck="false" data-field="smtp-server"
              placeholder="smtp.163.com" value="${email.smtp_server || ''}">
          </div>
          <div class="input-wrap" style="width:96px;flex:none">
            <input type="number" min="1" max="65535" data-field="smtp-port"
              placeholder="465" value="${email.smtp_port || 465}">
          </div>
        </div>
      </div>
      <div class="form-block">
        <p class="field-label">发件邮箱</p>
        <div class="input-wrap">
          <input type="email" autocomplete="off" spellcheck="false" data-field="email-sender"
            placeholder="you@163.com" value="${email.sender || ''}">
        </div>
      </div>
      <div class="form-block">
        <p class="field-label">邮箱授权码</p>
        <div class="input-wrap">
          <input type="password" autocomplete="off" spellcheck="false" data-field="email-pwd"
            placeholder="不是登录密码" value="${email.sender_pwd || ''}">
          <button type="button" class="secret-toggle" data-reveal="email-pwd" aria-label="显示或隐藏授权码">
            ${raw(icon('eye', 'icon-sm'))}</button>
        </div>
        <p class="form-help">163：设置 → POP3/SMTP/IMAP → 开启 SMTP 服务并生成授权码。</p>
      </div>
      <div class="form-block">
        <p class="field-label">收件邮箱</p>
        <div class="input-wrap">
          ${raw(icon('mail', 'icon-sm'))}
          <input type="email" autocomplete="off" spellcheck="false" data-field="email-receiver"
            placeholder="接收通知的邮箱" value="${email.receiver || ''}">
        </div>
      </div>
    </div>
  </div>`;
}

function statusGroupHtml(state) {
  const notify = state?.config?.notify || {};
  const last = state?.notify_last;
  const channel = (label, configured, iconName) => html`<div class="list-row">
    <span class="list-leading">${raw(icon(iconName))}</span>
    <span class="list-main"><span class="list-title">${label}</span>
      <span class="list-sub">${configured ? '已配置，抢课成功会发送' : '未配置'}</span></span>
    <span class="list-side">${raw(badge(configured ? '已启用' : '未配置', configured ? 'green' : 'gray'))}</span>
  </div>`;
  let lastRow;
  if (!last) {
    lastRow = html`<div class="list-row">
      <span class="list-leading">${raw(icon('clock'))}</span>
      <span class="list-main"><span class="list-title">上次通知</span>
        <span class="list-sub">还没有发送记录</span></span>
    </div>`;
  } else {
    const channelText = [
      last.feishu === true ? '飞书 ✓' : last.feishu === false ? '飞书 ✕' : '',
      last.email === true ? '邮件 ✓' : last.email === false ? '邮件 ✕' : '',
    ].filter(Boolean).join(' · ') || '未尝试任何通道';
    lastRow = html`<div class="list-row">
      <span class="list-leading">${raw(icon('clock'))}</span>
      <span class="list-main"><span class="list-title">上次通知</span>
        <span class="list-sub">${last.subject || '测试消息'} · ${channelText}</span></span>
      <span class="list-side">${raw(badge(last.ok ? '成功' : '失败', last.ok ? 'green' : 'red'))}
        <span class="list-value">${fmtRelative(last.at, serverNow())}</span></span>
    </div>`;
  }
  return channel('飞书机器人', Boolean(notify.feishu), 'send')
    + channel('邮件兜底', Boolean(notify.email), 'mail')
    + lastRow;
}

export default {
  async mount(root, ctx) {
    root.innerHTML = pageHtml(ctx.demo);
    const q = (selector) => root.querySelector(selector);
    let state = store.state;
    let config = null;
    let dirty = false;
    let destroyed = false;
    let saving = false;

    const setDirty = (value) => {
      dirty = value;
      renderSavebar();
    };

    const renderSavebar = () => {
      const bar = q('[data-savebar]');
      if (!dirty) {
        bar.innerHTML = '';
        return;
      }
      bar.innerHTML = html`<div class="settings-savebar">
        <span class="save-note">有未保存的更改${state?.monitor?.running ? '，保存后需重启监控才会生效' : ''}</span>
        <span class="save-actions">
          <button class="btn btn-sm btn-secondary" type="button" data-action="discard">放弃</button>
          ${state?.monitor?.running ? raw(html`<button class="btn btn-sm btn-secondary" type="button"
            data-action="save-restart">保存并重启</button>`) : ''}
          <button class="btn btn-sm btn-primary" type="button" data-action="save">保存</button>
        </span>
      </div>`;
    };

    const renderStatus = () => {
      q('[data-status-group]').innerHTML = statusGroupHtml(state);
      const notify = state?.config?.notify || {};
      const form = q('[data-form]');
      const feishuStatus = form.querySelector('[data-feishu-status]');
      const emailStatus = form.querySelector('[data-email-status]');
      if (feishuStatus) feishuStatus.innerHTML = badge(notify.feishu ? '已配置' : '未配置', notify.feishu ? 'green' : 'gray');
      if (emailStatus) emailStatus.innerHTML = badge(notify.email ? '已配置' : '未配置', notify.email ? 'green' : 'gray');
    };

    const fillForm = () => {
      q('[data-form]').innerHTML = formHtml(config);
      q('[data-form]').querySelectorAll('input').forEach((input) => {
        input.addEventListener('input', () => setDirty(true));
      });
      q('[data-form]').querySelectorAll('[data-reveal]').forEach((button) => {
        button.addEventListener('click', () => {
          const input = q(`[data-field="${button.dataset.reveal}"]`);
          if (!input) return;
          const reveal = input.type === 'password';
          input.type = reveal ? 'text' : 'password';
          button.innerHTML = icon(reveal ? 'eyeOff' : 'eye', 'icon-sm');
        });
      });
      renderStatus();
    };

    const collect = () => {
      const next = JSON.parse(JSON.stringify(config));
      next.feishu = next.feishu || {};
      next.email = next.email || {};
      next.feishu.webhook = q('[data-field="feishu-webhook"]').value.trim();
      next.feishu.secret = q('[data-field="feishu-secret"]').value.trim();
      next.email.smtp_server = q('[data-field="smtp-server"]').value.trim();
      next.email.smtp_port = Number(q('[data-field="smtp-port"]').value) || 465;
      next.email.sender = q('[data-field="email-sender"]').value.trim();
      next.email.sender_pwd = q('[data-field="email-pwd"]').value;
      next.email.receiver = q('[data-field="email-receiver"]').value.trim();
      return next;
    };

    const save = async ({ silent = false, restart = false } = {}) => {
      if (saving) return false;
      const next = collect();
      const channelReady = Boolean(next.feishu.webhook && next.feishu.webhook.startsWith('http'))
        || Boolean(next.email.sender && next.email.sender_pwd);
      if (!channelReady && !silent) {
        const ok = await confirmSheet({
          title: '两个通道都没填写',
          message: '不配置通知也能抢课，但抢到后不会收到提醒。仍要保存吗？',
          confirmLabel: '仍然保存',
          tone: 'warning',
        });
        if (!ok) return false;
      }
      saving = true;
      try {
        await store.saveConfig(next);
        config = next;
        setDirty(false);
        if (!silent) toast('通知配置已保存', { tone: 'success' });
        if (restart && state?.monitor?.running) {
          try {
            await store.restartMonitor();
            toast('监控已重启，新配置已生效', { tone: 'success' });
          } catch (error) {
            toast(error.message, { tone: 'error' });
          }
        }
        return true;
      } catch (error) {
        toast(error.message, { tone: 'error' });
        return false;
      } finally {
        saving = false;
      }
    };

    const test = async () => {
      if (!config) {
        toast('配置还没有加载完成', { tone: 'error' });
        return;
      }
      if (dirty) {
        const saved = await save({ silent: true });
        if (!saved) return;
      }
      const feishu = config?.feishu || {};
      const email = config?.email || {};
      if (!feishu.webhook && !(email.sender && email.sender_pwd)) {
        toast('先填写飞书 Webhook 或邮件通道，再发送测试', { tone: 'warning' });
        return;
      }
      const ok = await confirmSheet({
        title: '发送测试消息？',
        message: '会真的往已配置的飞书群 / 邮箱发一条测试消息，用于确认通道可用。',
        confirmLabel: '发送',
        tone: 'info',
      });
      if (!ok) return;
      openJobSheet(ctx, 'notify', {
        title: '发送测试通知',
        subtitle: '会真的发送一条消息到已配置的通道',
      });
    };

    const onClick = async (event) => {
      const actionEl = event.target.closest('[data-action]');
      if (!actionEl) return;
      const action = actionEl.dataset.action;
      if (action === 'test-notify') {
        event.preventDefault();
        test();
      } else if (action === 'save') {
        event.preventDefault();
        await save();
      } else if (action === 'save-restart') {
        event.preventDefault();
        await save({ restart: true });
      } else if (action === 'discard') {
        event.preventDefault();
        if (!config) return;
        fillForm();
        setDirty(false);
        toast('已放弃未保存的更改', { tone: 'info' });
      }
    };

    root.addEventListener('click', onClick);

    const beforeUnload = (event) => {
      if (!dirty) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    ctx.setLeaveGuard(async () => {
      if (!dirty) return true;
      return confirmSheet({
        title: '放弃未保存的更改？',
        message: '通知配置还没有保存，离开后这些修改会丢失。',
        confirmLabel: '放弃并离开',
        tone: 'danger',
      });
    });

    try {
      config = await store.loadConfig(true);
      if (!destroyed) fillForm();
    } catch (error) {
      q('[data-form]').innerHTML = `<div class="group group-pad">
        <p class="t-body t-red">读取配置失败：${error.message}</p>
        <p class="t-footnote t-secondary">请确认 config.json 可读，然后刷新页面。</p></div>`;
    }
    renderStatus();
    renderSavebar();

    return {
      update(next) {
        state = next;
        renderStatus();
        renderSavebar();
      },
      destroy() {
        destroyed = true;
        window.removeEventListener('beforeunload', beforeUnload);
        root.removeEventListener('click', onClick);
      },
    };
  },
};
