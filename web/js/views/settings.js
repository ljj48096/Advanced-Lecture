import { icon } from '../icons.js';
import { html, raw } from '../format.js';
import {
  badge, confirmSheet, copyText, openSheet, switchControl, toast, applyTheme, getTheme,
} from '../ui.js';
import * as store from '../store.js';
import { openJobSheet } from '../job-ui.js';

const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日'];
const CAMPUSES = ['四平路校区', '嘉定校区', '沪西校区'];

const STEP_SPECS = {
  poll_interval: { min: 1, max: 60, step: 1, decimals: 0, suffix: '秒' },
  'poll_jitter.min': { min: 0, max: 60, step: 1, decimals: 0, suffix: '秒' },
  'poll_jitter.max': { min: 0, max: 60, step: 1, decimals: 0, suffix: '秒' },
  grab_retry_interval: { min: 0.1, max: 5, step: 0.1, decimals: 1, suffix: '秒' },
  startup_retry_interval: { min: 5, max: 600, step: 5, decimals: 0, suffix: '秒' },
  grab_prepare_lead_seconds: { min: 0, max: 1800, step: 30, decimals: 0, suffix: '秒' },
};

function levelSpec(level) {
  return { min: 0, max: 99, step: 1, decimals: 0, suffix: '门' };
}

function getPath(obj, path) {
  return String(path).split('.').reduce((acc, key) => (acc == null ? undefined : acc[key]), obj);
}

function setPath(obj, path, value) {
  const keys = String(path).split('.');
  let cursor = obj;
  keys.forEach((key, index) => {
    if (index === keys.length - 1) {
      cursor[key] = value;
    } else {
      if (!cursor[key] || typeof cursor[key] !== 'object') cursor[key] = {};
      cursor = cursor[key];
    }
  });
}

function stepLabel(spec, value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return `0 ${spec.suffix}`;
  return `${number.toFixed(spec.decimals || 0)} ${spec.suffix}`;
}

function stepper(path, spec) {
  return html`<div class="stepper" data-stepper-path="${path}">
    <button class="stepper-btn" type="button" data-step-path="${path}" data-step-dir="-1" aria-label="减少 ${path}">
      ${raw(icon('minus', 'icon-sm'))}</button>
    <span class="stepper-value" data-step-value="${path}">0</span>
    <button class="stepper-btn" type="button" data-step-path="${path}" data-step-dir="1" aria-label="增加 ${path}">
      ${raw(icon('plus', 'icon-sm'))}</button>
  </div>`;
}

function fieldBlock({ label, path, value, placeholder = '', help = '', type = 'text', mono = false }) {
  return html`<div class="form-block">
    <p class="field-label">${label}</p>
    <div class="input-wrap">
      <input type="${type}" data-bind="${path}" value="${value ?? ''}"
        placeholder="${placeholder}" autocomplete="off" spellcheck="false"
        class="${mono ? 'form-input is-mono' : ''}" style="background:none;padding:0;height:auto">
    </div>
    ${help ? raw(html`<p class="form-help">${help}</p>`) : ''}
  </div>`;
}

function secretBlock({ label, path, value, placeholder = '', help = '', iconName = 'shield' }) {
  return html`<div class="form-block">
    <p class="field-label">${label}</p>
    <div class="input-wrap">
      ${raw(icon(iconName, 'icon-sm'))}
      <input type="password" data-bind="${path}" value="${value ?? ''}"
        placeholder="${placeholder}" autocomplete="off" spellcheck="false">
      <button type="button" class="secret-toggle" data-reveal-for="${path}" aria-label="显示或隐藏 ${label}">
        ${raw(icon('eye', 'icon-sm'))}</button>
    </div>
    ${help ? raw(html`<p class="form-help">${help}</p>`) : ''}
  </div>`;
}

function pageHtml(demo) {
  return html`<div class="page" data-page="settings">
    <header class="page-head">
      <div class="page-head-main">
        <h1 class="page-title">设置</h1>
        <p class="page-sub">登录 Cookie、监控筛选、扫描节奏与本地数据。保存后按需重启监控生效。</p>
      </div>
      <div class="page-actions">
        ${demo ? raw(html`<span class="page-demo-pill">${raw(icon('info', 'icon-xs'))}演示</span>`) : ''}
        <button class="btn btn-sm btn-secondary" type="button" data-action="reload-config">
          ${raw(icon('refresh', 'icon-sm'))}<span>重新载入</span>
        </button>
        <button class="btn btn-sm btn-tinted" type="button" data-action="save-selftest">
          ${raw(icon('shield', 'icon-sm'))}<span>自检</span>
        </button>
      </div>
    </header>
    <div data-alert></div>
    <div data-config>
      <div class="group" style="margin-top:12px">
        <div class="skeleton-row"><div class="skeleton" style="height:160px;width:100%"></div></div>
      </div>
    </div>
    <div data-savebar></div>
    <p class="page-foot">
      仅用于学习研究。请遵守平台管理规定，不要对接口施加异常流量；使用自动化工具存在账号受限风险。
    </p>
  </div>`;
}

function configHtml(config, state) {
  const session = config.session || {};
  const jitter = config.poll_jitter || {};
  const limits = config.class_level_limit || {};
  const limitEnabled = Object.keys(limits).length > 0;
  const levelKeys = [...new Set(['校级', '院级', ...Object.keys(limits)])];
  const weekdays = config.target_weekdays === 'all' ? null : config.target_weekdays || [];
  const terminal = config.terminal_fun || {};
  const feishu = config.feishu || {};
  const email = config.email || {};
  const sessionStatus = state?.session?.valid;
  const sessionLabel = sessionStatus === true ? '登录有效' : sessionStatus === false ? '登录已过期' : '尚未验证';
  const sessionTone = sessionStatus === true ? 'green' : sessionStatus === false ? 'red' : 'gray';

  return html`<div class="settings-grid">
    <div>
      <section class="section">
        <div class="section-head"><h2>登录与会话</h2><span class="section-note">必需</span></div>
        <div class="group">
          <div class="list-row" data-session-row>
            <span class="list-leading">${raw(icon('shield'))}</span>
            <span class="list-main"><span class="list-title">会话状态</span>
              <span class="list-sub" data-session-detail>Windows / 微信抓取 · 服务器校时 —</span></span>
            <span class="list-side" data-session-badge>${raw(badge(sessionLabel, sessionTone))}</span>
          </div>
          ${raw(secretBlock({
            label: 'PG.ASP.Session.ID（主会话）', path: 'session.pg_asp_session_id',
            value: session.pg_asp_session_id, placeholder: '微信抓包自动写入，也可以手动粘贴',
            help: '必需。ASP 会话滑动过期：停止监控约 20 分钟以上就会失效。',
          }))}
          ${raw(secretBlock({
            label: 'PG.ASP.WeiXinCode.ID（微信码）', path: 'session.pg_asp_weixin_code_id',
            value: session.pg_asp_weixin_code_id, placeholder: '可为空',
            help: '可选。新版接口主要依赖主会话与 token。',
          }))}
          ${raw(secretBlock({
            label: 'token', path: 'session.token', value: session.token,
            placeholder: '抓包自动写入；抓不到可留空', iconName: 'link',
            help: '新版前端在请求头里带 token；缺失时部分接口仍可用。',
          }))}
        </div>
        <p class="group-note">Cookie 只写入本机 config.json（已 gitignore），不会上传到任何服务器。</p>
      </section>

      <section class="section">
        <div class="section-head"><h2>监控筛选</h2><span class="section-note">决定哪些讲座会被自动抢</span></div>
        <div class="group">
          <div class="form-block">
            <p class="field-label">目标星期</p>
            <div class="chip-row" data-weekday-picker data-weekdays="${JSON.stringify(weekdays)}">
              <button type="button" class="chip ${weekdays === null ? 'is-selected' : ''}" data-day-all>不限</button>
              ${raw(WEEKDAY_LABELS.map((label, index) => html`
                <button type="button" class="chip day-chip ${weekdays?.includes(index + 1) ? 'is-selected' : ''}"
                  data-day="${index + 1}" aria-label="周${label}">${label}</button>`).join(''))}
            </div>
            <p class="form-help">「不限」会抢所有上课日；选择具体日期后只抢这些天。</p>
          </div>
          <div class="form-block">
            <p class="field-label">目标校区</p>
            <div class="chip-row" data-campus-picker>
              <button type="button" class="chip ${!config.target_campus ? 'is-selected' : ''}" data-campus="">不限</button>
              ${raw(CAMPUSES.map((campus) => html`
                <button type="button" class="chip ${config.target_campus === campus ? 'is-selected' : ''}"
                  data-campus="${campus}">${campus}</button>`).join(''))}
            </div>
            <div class="input-wrap" style="margin-top:10px">
              ${raw(icon('pin', 'icon-sm'))}
              <input type="text" data-bind="target_campus" value="${config.target_campus || ''}"
                placeholder="或输入地点关键词，如「逸夫楼」" autocomplete="off">
            </div>
            <p class="form-help">对讲座地点做包含匹配；留空表示不限校区。</p>
          </div>
          <div class="form-row" style="min-height:58px">
            <span class="form-label">启用级别限抢
              <small>按级别限制累计抢到的课程数</small></span>
            ${raw(switchControl({ id: 'level-limit-enabled', checked: limitEnabled, label: '启用级别限抢' }))}
          </div>
          <div data-level-section ${limitEnabled ? '' : 'hidden'}>
            ${raw(levelKeys.map((level) => html`<div class="form-row">
              <span class="form-label">${level}<small>0 表示不抢该级别；留空级别配置表示不限</small></span>
              <span class="form-value">${raw(stepper(`class_level_limit.${level}`, levelSpec(level)))}</span>
            </div>`).join(''))}
          </div>
          <div class="form-row">
            <span class="form-label">提前准备
              <small>报名开放前多少秒进入抢课流程</small></span>
            <span class="form-value">${raw(stepper('grab_prepare_lead_seconds', STEP_SPECS.grab_prepare_lead_seconds))}</span>
          </div>
        </div>
      </section>

      <section class="section">
        <div class="section-head"><h2>扫描节奏</h2><span class="section-note">扫描与提交互不影响</span></div>
        <div class="group">
          <div class="form-row">
            <span class="form-label">轮询间隔<small>每轮扫描讲座列表的间隔</small></span>
            <span class="form-value">${raw(stepper('poll_interval', STEP_SPECS.poll_interval))}</span>
          </div>
          <div class="form-row">
            <span class="form-label">随机抖动<small>实际间隔 = 轮询间隔 + 随机抖动</small></span>
            ${raw(switchControl({ id: 'jitter-enabled', checked: Boolean(jitter.enabled), label: '随机抖动' }))}
          </div>
          <div data-jitter-section ${jitter.enabled ? '' : 'hidden'}>
            <div class="form-row">
              <span class="form-label">抖动下限</span>
              <span class="form-value">${raw(stepper('poll_jitter.min', STEP_SPECS['poll_jitter.min']))}</span>
            </div>
            <div class="form-row">
              <span class="form-label">抖动上限</span>
              <span class="form-value">${raw(stepper('poll_jitter.max', STEP_SPECS['poll_jitter.max']))}</span>
            </div>
          </div>
          <div class="form-row">
            <span class="form-label">抢课提交间隔<small>进入抢课后每次提交报名的间隔</small></span>
            <span class="form-value">${raw(stepper('grab_retry_interval', STEP_SPECS.grab_retry_interval))}</span>
          </div>
          <div class="form-row">
            <span class="form-label">启动重试间隔<small>服务端 5xx / 网络异常时重试</small></span>
            <span class="form-value">${raw(stepper('startup_retry_interval', STEP_SPECS.startup_retry_interval))}</span>
          </div>
        </div>
        <p class="group-note">秒空的课建议轮询 3–5 秒；减小抢课提交间隔请求量会成倍上升，注意平台限流。</p>
      </section>

      <details class="disclosure" style="margin-top:28px">
        <summary>${raw(icon('settings'))}<span>高级选项</span>${raw(icon('chevronRight'))}</summary>
        <div class="disclosure-content">
          <div class="group" style="margin-top:4px">
            <div class="form-block">
              <p class="field-label">应用级 Authorization</p>
              <textarea class="form-textarea" data-bind="authorization" rows="3"
                spellcheck="false">${config.authorization || ''}</textarea>
              <p class="form-help">来自讲座前端 config.js 的公共值，会随前端版本轮换；通常不需要手动修改。</p>
            </div>
            <div class="form-row">
              <span class="form-label">终端趣味化<small>只影响命令行运行时的终端显示</small></span>
              ${raw(switchControl({ id: 'terminal-enabled', checked: terminal.enabled !== false, label: '终端趣味化' }))}
            </div>
            <div class="form-row">
              <span class="form-label">抢到后响一声</span>
              ${raw(switchControl({ id: 'terminal-sound', checked: Boolean(terminal.sound), label: '提示音' }))}
            </div>
            <div class="form-row">
              <span class="form-label">抢到后反色闪烁</span>
              ${raw(switchControl({ id: 'terminal-flash', checked: Boolean(terminal.flash), label: '闪烁' }))}
            </div>
            ${raw(fieldBlock({
              label: '日志文件路径', path: 'log_path', value: config.log_path,
              placeholder: './monitor.log', help: '相对路径基于项目目录。',
            }))}
            ${raw(fieldBlock({
              label: '飞书 Webhook（备用入口）', path: 'feishu.webhook', value: feishu.webhook,
              placeholder: 'https://open.feishu.cn/...', help: '更推荐在「通知」页配置。',
            }))}
            ${raw(fieldBlock({
              label: '通知邮箱（备用入口）', path: 'email.sender', value: email.sender,
              placeholder: 'you@163.com', help: '更推荐在「通知」页配置授权码。',
            }))}
          </div>
        </div>
      </details>
    </div>

    <aside class="settings-aside">
      <section class="section">
        <div class="section-head"><h2>当前状态</h2></div>
        <div class="group">
          <div class="list-row">
            <span class="list-leading">${raw(icon('power'))}</span>
            <span class="list-main"><span class="list-title">监控</span>
              <span class="list-sub">${state?.monitor?.running ? '正在运行' : state?.monitor?.phase === 'error' ? '启动失败' : '未运行'}</span></span>
            <span class="list-side">${raw(badge(state?.monitor?.running ? '运行中' : '已停止',
              state?.monitor?.running ? 'green' : state?.monitor?.phase === 'error' ? 'red' : 'gray'))}</span>
          </div>
          <div class="list-row">
            <span class="list-leading">${raw(icon('clock'))}</span>
            <span class="list-main"><span class="list-title">服务器校时</span>
              <span class="list-sub">${state?.session?.valid
                ? `偏差 ${Number(state.session.offset || 0) >= 0 ? '+' : ''}${Number(state.session.offset || 0).toFixed(3)} 秒`
                : '启动监控后自动校时'}</span></span>
          </div>
          <div class="list-row">
            <span class="list-leading">${raw(icon('shield'))}</span>
            <span class="list-main"><span class="list-title">人脸采集</span>
              <span class="list-sub">${state?.session?.face === true ? '已完成' : state?.session?.face === false ? '未完成，无法报名' : '尚未检查'}</span></span>
          </div>
          <div class="list-row">
            <span class="list-leading">${raw(icon('records'))}</span>
            <a class="list-main" href="#/records"><span class="list-title">抢课记录</span>
              <span class="list-sub">已抢到 ${state?.records?.grabbed || 0} 门 · 失败 ${state?.records?.failed || 0} 门</span></a>
            <span class="list-side">${raw(icon('chevronRight', 'list-chevron'))}</span>
          </div>
        </div>
      </section>

      <section class="section">
        <div class="section-head"><h2>外观</h2></div>
        <div class="group">
          <div class="theme-row">
            <div class="segmented" role="group" aria-label="外观主题">
              ${raw([['auto', '跟随系统'], ['light', '浅色'], ['dark', '深色']].map(([value, label]) => html`
                <button type="button" class="segmented-item" data-theme-option="${value}">${label}</button>`).join(''))}
            </div>
          </div>
        </div>
      </section>

      <section class="section">
        <div class="section-head"><h2>登录 Cookie</h2></div>
        <div class="group">
          <div class="list-row">
            <span class="list-leading">${raw(icon('link'))}</span>
            <span class="list-main"><span class="list-title">抓取与更新</span>
              <span class="list-sub">用 mitmproxy 抓手机微信，自动写入 config.json</span></span>
            <span class="list-side"><button class="btn btn-sm btn-tinted" type="button"
              data-action="cookie-guide">查看</button></span>
          </div>
          <div class="list-row">
            <span class="list-leading">${raw(icon('shield'))}</span>
            <span class="list-main"><span class="list-title">链路自检</span>
              <span class="list-sub">验证会话、人脸、详情与领码接口</span></span>
            <span class="list-side"><button class="btn btn-sm btn-secondary" type="button"
              data-action="save-selftest">运行</button></span>
          </div>
        </div>
      </section>

      <section class="section">
        <div class="section-head"><h2>本地数据</h2></div>
        <div class="group">
          <button class="list-row" type="button" data-action="export-config">
            <span class="list-leading">${raw(icon('external'))}</span>
            <span class="list-main"><span class="list-title">导出配置</span>
              <span class="list-sub">包含 Cookie 与通知密钥，请妥善保管</span></span>
            <span class="list-side">${raw(icon('chevronRight', 'list-chevron'))}</span>
          </button>
          <button class="list-row" type="button" data-action="import-config">
            <span class="list-leading">${raw(icon('copy'))}</span>
            <span class="list-main"><span class="list-title">导入配置</span>
              <span class="list-sub">选择之前导出的 JSON 文件</span></span>
            <span class="list-side">${raw(icon('chevronRight', 'list-chevron'))}</span>
          </button>
          <a class="list-row" href="#/records">
            <span class="list-leading">${raw(icon('trash'))}</span>
            <span class="list-main"><span class="list-title">管理与清理记录</span>
              <span class="list-sub">删除已抢/失败记录可重置限抢计数</span></span>
            <span class="list-side">${raw(icon('chevronRight', 'list-chevron'))}</span>
          </a>
        </div>
        <input type="file" accept=".json,application/json" data-config-file hidden>
      </section>

      <section class="section">
        <div class="section-head"><h2>关于</h2></div>
        <div class="group">
          <div class="list-row">
            <span class="list-leading">${raw(icon('info'))}</span>
            <span class="list-main"><span class="list-title">高等讲堂控制台</span>
              <span class="list-sub">版本 v${state?.app?.version || '1.0.0'} · Python ${state?.app?.python || '—'}</span></span>
          </div>
          <div class="list-row">
            <span class="list-leading">${raw(icon('server'))}</span>
            <span class="list-main"><span class="list-title">本地地址</span>
              <span class="list-sub mono" style="font-size:11px">${location.origin}</span></span>
          </div>
        </div>
        <p class="group-note">仅供学习研究，请遵守平台管理规定，勿对接口施加异常流量。</p>
      </section>
    </aside>
  </div>`;
}

function guideHtml() {
  return html`
    <p class="t-body t-secondary" style="margin-bottom:14px">
      Cookie 来自手机微信的登录态。该平台只认真实微信客户端，下面的流程约 10 分钟。
    </p>
    <div class="group" style="margin-bottom:12px">
      <div class="guide-step">
        <span class="guide-num">1</span>
        <div><div class="guide-title">电脑开热点，手机连上</div>
          <p class="guide-text">Windows：设置 → 网络和 Internet → 移动热点，共享来源选 WLAN。手机连接后网关通常是 192.168.137.1。</p></div>
      </div>
      <div class="guide-step">
        <span class="guide-num">2</span>
        <div><div class="guide-title">电脑启动 mitmproxy</div>
          <p class="guide-text">在项目目录运行下面两条命令，终端保持打开：</p>
          <div class="code-block" style="margin-top:8px">
            <code>pip install mitmproxy
mitmdump -s capture_cookie.py -p 8080 --set block_global=false</code>
            <button class="copy-btn" type="button" data-copy-code>复制</button>
          </div>
        </div>
      </div>
      <div class="guide-step">
        <span class="guide-num">3</span>
        <div><div class="guide-title">手机设置 HTTP 代理</div>
          <p class="guide-text">WiFi 详情 → 配置代理 → 手动：服务器 192.168.137.1，端口 8080。部分机型在「修改网络 → 高级选项」里。</p></div>
      </div>
      <div class="guide-step">
        <span class="guide-num">4</span>
        <div><div class="guide-title">安装并信任 mitmproxy 证书</div>
          <p class="guide-text">手机浏览器打开 http://mitm.it 下载证书。iPhone 还要到「通用 → 关于本机 → 证书信任设置」打开完整信任。Android 7+ 可能不把用户证书交给微信，建议用 iPhone。</p></div>
      </div>
      <div class="guide-step">
        <span class="guide-num">5</span>
        <div><div class="guide-title">彻底退出微信再打开</div>
          <p class="guide-text">在多任务里划掉微信，重新打开，然后从「文件传输助手」进入 https://lecture.tongji.edu.cn/wxpage/index 并授权登录。</p></div>
      </div>
      <div class="guide-step">
        <span class="guide-num">6</span>
        <div><div class="guide-title">看到 [CAPTURE] 后回到这里</div>
          <p class="guide-text">capture_cookie.py 会把 Cookie、token 和公开 Authorization 自动写进 config.json。点下方「重新载入配置」即可看到已填写。</p></div>
      </div>
    </div>
    <div class="callout is-warning">
      ${raw(icon('alert', 'icon-sm'))}
      <span>抓完后建议关闭手机代理、删除 mitmproxy 证书、断开热点。不要在不信任的网络里长期开启代理。</span>
    </div>`;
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

    const renderSavebar = () => {
      const bar = q('[data-savebar]');
      if (!dirty || !config) {
        bar.innerHTML = '';
        return;
      }
      bar.innerHTML = html`<div class="settings-savebar">
        <span class="save-note">有未保存的更改${state?.monitor?.running ? '；保存后需重启监控才会生效' : ''}</span>
        <span class="save-actions">
          <button class="btn btn-sm btn-secondary" type="button" data-action="discard">放弃</button>
          ${state?.monitor?.running ? raw(html`<button class="btn btn-sm btn-secondary" type="button"
            data-action="save-restart">保存并重启</button>`) : ''}
          <button class="btn btn-sm btn-primary" type="button" data-action="save">保存</button>
        </span>
      </div>`;
    };

    const setDirty = (value) => {
      dirty = value;
      renderSavebar();
    };

    const formatAllSteppers = () => {
      root.querySelectorAll('[data-stepper-path]').forEach((stepperEl) => {
        const path = stepperEl.dataset.stepperPath;
        const valueEl = stepperEl.querySelector('[data-step-value]');
        const spec = STEP_SPECS[path] || levelSpec();
        const value = Number(getPath(config, path) ?? 0);
        if (valueEl) valueEl.textContent = stepLabel(spec, value);
        stepperEl.querySelectorAll('[data-step-dir]').forEach((button) => {
          const dir = Number(button.dataset.stepDir);
          const next = value + dir * spec.step;
          button.disabled = next < spec.min || next > spec.max;
        });
      });
    };

    const renderWeekdays = () => {
      const picker = q('[data-weekday-picker]');
      if (!picker) return;
      const rule = config.target_weekdays;
      picker.querySelector('[data-day-all]')?.classList.toggle('is-selected', rule === 'all');
      picker.querySelectorAll('[data-day]').forEach((el) => {
        const day = Number(el.dataset.day);
        const selected = Array.isArray(rule) && rule.includes(day);
        el.classList.toggle('is-selected', selected);
      });
      picker.dataset.weekdays = JSON.stringify(rule === 'all' ? null : rule);
    };

    const renderCampus = () => {
      const picker = q('[data-campus-picker]');
      if (!picker) return;
      picker.querySelectorAll('[data-campus]').forEach((el) => {
        el.classList.toggle('is-selected', (el.dataset.campus || '') === (config.target_campus || ''));
      });
    };

    const renderLevelSection = () => {
      const section = q('[data-level-section]');
      const enabled = Object.keys(config.class_level_limit || {}).length > 0;
      if (section) section.hidden = !enabled;
      const toggle = q('#level-limit-enabled');
      if (toggle) toggle.checked = enabled;
      formatAllSteppers();
    };

    const renderSessionStatus = () => {
      const badgeEl = q('[data-session-badge]');
      const detail = q('[data-session-detail]');
      if (!badgeEl || !detail) return;
      const session = state?.session || {};
      const valid = session.valid;
      const label = valid === true ? '登录有效' : valid === false ? '登录已过期' : '尚未验证';
      badgeEl.innerHTML = badge(label, valid === true ? 'green' : valid === false ? 'red' : 'gray');
      const offset = Number(session.offset || 0);
      detail.textContent = `${session.face === true ? '人脸已完成' : session.face === false ? '人脸未完成' : '人脸待检查'}`
        + ` · 校时 ${session.valid ? `${offset >= 0 ? '+' : ''}${offset.toFixed(3)}s` : '—'}`
        + (state?.monitor?.running ? ' · 监控运行中' : '');
    };

    const renderAlert = () => {
      const alert = q('[data-alert]');
      if (!alert) return;
      if (!config) {
        alert.innerHTML = '';
        return;
      }
      const sessionMissing = !config.session?.pg_asp_session_id
        || String(config.session.pg_asp_session_id).includes('填写');
      alert.innerHTML = sessionMissing ? html`<div class="alert-banner" role="alert">
        ${raw(icon('alert', 'icon-sm'))}
        <span>还没有登录 Cookie，监控无法启动。按「登录 Cookie」卡片里的步骤抓取，或手动粘贴。</span>
        <button class="banner-action" type="button" data-action="cookie-guide">抓取步骤</button>
      </div>` : '';
    };

    const bindForm = () => {
      const form = q('[data-config]');
      form.querySelectorAll('[data-bind]').forEach((input) => {
        const handler = () => {
          let value = input.type === 'checkbox' ? input.checked : input.value;
          if (input.type === 'number') {
            value = Number(value);
            if (!Number.isFinite(value)) value = 0;
          }
          setPath(config, input.dataset.bind, value);
          if (input.dataset.bind === 'target_campus') renderCampus();
          setDirty(true);
        };
        input.addEventListener(input.tagName === 'SELECT' || input.type === 'checkbox' ? 'change' : 'input', handler);
      });
      form.querySelectorAll('[data-reveal-for]').forEach((button) => {
        button.addEventListener('click', () => {
          const input = form.querySelector(`[data-bind="${button.dataset.revealFor}"]`);
          if (!input) return;
          const reveal = input.type === 'password';
          input.type = reveal ? 'text' : 'password';
          button.innerHTML = icon(reveal ? 'eyeOff' : 'eye', 'icon-sm');
        });
      });
      form.querySelector('#level-limit-enabled')?.addEventListener('change', (event) => {
        if (event.target.checked) {
          config.class_level_limit = Object.keys(config.class_level_limit || {}).length
            ? config.class_level_limit
            : { 校级: 2, 院级: 5 };
        } else {
          config.class_level_limit = {};
        }
        renderLevelSection();
        setDirty(true);
      });
      form.querySelector('#jitter-enabled')?.addEventListener('change', (event) => {
        config.poll_jitter = config.poll_jitter || { enabled: true, min: 1, max: 3 };
        config.poll_jitter.enabled = event.target.checked;
        const section = form.querySelector('[data-jitter-section]');
        if (section) section.hidden = !event.target.checked;
        setDirty(true);
      });
      form.querySelector('[data-day-all]')?.addEventListener('click', () => {
        config.target_weekdays = 'all';
        renderWeekdays();
        setDirty(true);
      });
      form.querySelectorAll('[data-day]').forEach((button) => {
        button.addEventListener('click', () => {
          const day = Number(button.dataset.day);
          let rule = config.target_weekdays;
          if (rule === 'all') rule = [];
          const set = new Set(rule);
          if (set.has(day)) {
            if (set.size === 1) {
              toast('至少保留一天，或选择「不限」', { tone: 'warning' });
              return;
            }
            set.delete(day);
          } else {
            set.add(day);
          }
          config.target_weekdays = [...set].sort((a, b) => a - b);
          renderWeekdays();
          setDirty(true);
        });
      });
      form.querySelectorAll('[data-campus]').forEach((button) => {
        button.addEventListener('click', () => {
          config.target_campus = button.dataset.campus || '';
          const input = form.querySelector('[data-bind="target_campus"]');
          if (input) input.value = config.target_campus;
          renderCampus();
          setDirty(true);
        });
      });
      if (config.terminal_fun === undefined) config.terminal_fun = {};
      const terminalBindings = [
        ['#terminal-enabled', 'enabled'],
        ['#terminal-sound', 'sound'],
        ['#terminal-flash', 'flash'],
      ];
      terminalBindings.forEach(([selector, key]) => {
        form.querySelector(selector)?.addEventListener('change', (event) => {
          config.terminal_fun = config.terminal_fun || {};
          config.terminal_fun[key] = event.target.checked;
          setDirty(true);
        });
      });
      form.querySelector('[data-config-file]')?.addEventListener('change', (event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        importConfig(file);
      });
    };

    const fillForm = () => {
      const form = q('[data-config]');
      form.innerHTML = configHtml(config, state);
      bindForm();
      applyTheme(getTheme());
      formatAllSteppers();
      renderSessionStatus();
      renderAlert();
      renderSavebar();
    };

    const applyStepper = (path, dir) => {
      const spec = STEP_SPECS[path] || levelSpec();
      const current = Number(getPath(config, path) ?? 0);
      const next = Math.min(spec.max, Math.max(spec.min, current + dir * spec.step));
      const rounded = spec.decimals ? Number(next.toFixed(spec.decimals)) : Math.round(next);
      setPath(config, path, rounded);
      formatAllSteppers();
      setDirty(true);
    };

    const save = async ({ restart = false, silent = false } = {}) => {
      if (!config || saving) return false;
      saving = true;
      try {
        const res = await store.saveConfig(config);
        config = JSON.parse(JSON.stringify(res.config));
        dirty = false;
        fillForm();
        if (!silent) {
          toast('配置已保存', { tone: 'success' });
          if (state?.monitor?.running && !restart) {
            toast('重启监控后新配置才会生效', { tone: 'warning', duration: 4500 });
          }
        }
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

    const cookieGuide = () => {
      const close = openSheet({
        title: '抓取登录 Cookie',
        subtitle: 'mitmproxy + 手机微信 · 约 10 分钟',
        body: guideHtml(),
        actions: [
          { label: '关闭', tone: 'secondary' },
          { label: '重新载入配置', tone: 'primary', close: false, onClick: async () => {
            try {
              config = await store.loadConfig(true);
              dirty = false;
              fillForm();
              close();
              toast('已重新载入 config.json', { tone: 'success' });
            } catch (error) {
              toast(error.message, { tone: 'error' });
            }
          } },
        ],
        onMount(wrap) {
          wrap.querySelector('[data-copy-code]')?.addEventListener('click', (event) => {
            const code = event.currentTarget.closest('.code-block')?.querySelector('code')?.textContent || '';
            copyText(code, '命令已复制');
          });
        },
      });
    };

    const exportConfig = async () => {
      if (!config) return;
      const ok = await confirmSheet({
        title: '导出配置文件？',
        message: '导出的 JSON 包含登录 Cookie、token 与通知密钥，请只保存在可信设备上。',
        confirmLabel: '导出',
        tone: 'info',
      });
      if (!ok) return;
      const blob = new Blob([`${JSON.stringify(config, null, 2)}\n`], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'config.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast('配置已导出', { tone: 'success' });
    };

    const importConfig = async (file) => {
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('文件内容不是 JSON 对象');
        }
        config = parsed;
        dirty = true;
        fillForm();
        toast('配置已载入，检查后点「保存」写入', { tone: 'success', duration: 4500 });
      } catch (error) {
        toast(`导入失败：${error.message}`, { tone: 'error' });
      }
    };

    const reload = async () => {
      if (dirty) {
        const ok = await confirmSheet({
          title: '放弃未保存的更改？',
          message: '重新载入会丢弃当前未保存的修改。',
          confirmLabel: '重新载入',
          tone: 'danger',
        });
        if (!ok) return;
      }
      try {
        config = await store.loadConfig(true);
        dirty = false;
        fillForm();
        toast('已从 config.json 重新载入', { tone: 'success' });
      } catch (error) {
        toast(error.message, { tone: 'error' });
      }
    };

    const selftest = async () => {
      if (dirty) {
        const ok = await confirmSheet({
          title: '先保存再自检？',
          message: '自检读取的是磁盘上的 config.json；当前有未保存的修改。',
          confirmLabel: '保存并自检',
          tone: 'info',
        });
        if (!ok) return;
        const saved = await save({ silent: true });
        if (!saved) return;
      }
      openJobSheet(ctx, 'selftest', {
        title: '链路自检',
        subtitle: '检查会话、人脸与抢课相关接口，不会提交报名',
      });
    };

    const onClick = async (event) => {
      const stepButton = event.target.closest('[data-step-path]');
      if (stepButton) {
        event.preventDefault();
        applyStepper(stepButton.dataset.stepPath, Number(stepButton.dataset.stepDir));
        return;
      }
      const themeButton = event.target.closest('[data-theme-option]');
      if (themeButton) {
        event.preventDefault();
        applyTheme(themeButton.dataset.themeOption);
        return;
      }
      const actionEl = event.target.closest('[data-action]');
      if (!actionEl) return;
      const action = actionEl.dataset.action;
      if (action === 'save') {
        event.preventDefault();
        await save();
      } else if (action === 'save-restart') {
        event.preventDefault();
        await save({ restart: true });
      } else if (action === 'discard') {
        event.preventDefault();
        if (!config) return;
        try {
          config = await store.loadConfig(true);
        } catch {
          /* 保留当前配置 */
        }
        dirty = false;
        fillForm();
        toast('已放弃未保存的更改', { tone: 'info' });
      } else if (action === 'reload-config') {
        event.preventDefault();
        reload();
      } else if (action === 'cookie-guide') {
        event.preventDefault();
        cookieGuide();
      } else if (action === 'save-selftest') {
        event.preventDefault();
        selftest();
      } else if (action === 'export-config') {
        event.preventDefault();
        exportConfig();
      } else if (action === 'import-config') {
        event.preventDefault();
        q('[data-config-file]')?.click();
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
        message: '设置还没有保存，离开后这些修改会丢失。',
        confirmLabel: '放弃并离开',
        tone: 'danger',
      });
    });

    try {
      config = await store.loadConfig(true);
      if (!destroyed) fillForm();
    } catch (error) {
      q('[data-config]').innerHTML = `<div class="group group-pad">
        <p class="t-body t-red">读取配置失败：${error.message}</p>
        <p class="t-footnote t-secondary">请确认 config.json 可读，然后点「重新载入」。</p></div>`;
    }

    return {
      update(next) {
        state = next;
        renderSessionStatus();
        renderAlert();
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
