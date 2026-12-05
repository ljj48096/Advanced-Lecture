const TZ = 'Asia/Shanghai';

const timeFmt = new Intl.DateTimeFormat('zh-CN', {
  timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const secondsFmt = new Intl.DateTimeFormat('zh-CN', {
  timeZone: TZ, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
const monthDayFmt = new Intl.DateTimeFormat('zh-CN', {
  timeZone: TZ, month: 'long', day: 'numeric',
});
const fullDateFmt = new Intl.DateTimeFormat('zh-CN', {
  timeZone: TZ, year: 'numeric', month: 'long', day: 'numeric',
});
const weekdayFmt = new Intl.DateTimeFormat('zh-CN', { timeZone: TZ, weekday: 'short' });
const dateKeyFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
});

const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function raw(value) {
  return { __raw: String(value ?? '') };
}

function renderValue(value) {
  if (value == null || value === false || value === true) return '';
  if (Array.isArray(value)) return value.map(renderValue).join('');
  if (value && typeof value === 'object' && '__raw' in value) return value.__raw;
  return escapeHtml(value);
}

/** 安全模板：所有插值默认转义，raw() 明确放行受信任的 HTML */
export function html(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i += 1) {
    out += renderValue(values[i]) + strings[i + 1];
  }
  return out;
}

export function cls(...parts) {
  return parts.filter(Boolean).join(' ');
}

let clockOffset = 0;
export function setClockOffset(seconds) {
  const n = Number(seconds);
  if (Number.isFinite(n)) clockOffset = n;
}
export function serverNow() {
  return Date.now() / 1000 + clockOffset;
}

export function fmtClock(epoch = serverNow()) {
  return secondsFmt.format(new Date(epoch * 1000));
}

export function fmtTime(epoch) {
  if (!epoch) return '—';
  return timeFmt.format(new Date(epoch * 1000));
}

export function fmtMonthDay(epoch) {
  if (!epoch) return '—';
  return monthDayFmt.format(new Date(epoch * 1000));
}

export function fmtFullDate(epoch) {
  if (!epoch) return '—';
  return fullDateFmt.format(new Date(epoch * 1000));
}

export function weekdayCN(epochOrNumber) {
  if (typeof epochOrNumber === 'number' && epochOrNumber >= 1 && epochOrNumber <= 7 && epochOrNumber < 100) {
    return WEEKDAYS[epochOrNumber - 1];
  }
  if (!epochOrNumber) return '';
  return weekdayFmt.format(new Date(epochOrNumber * 1000));
}

export function dateKey(epoch) {
  return dateKeyFmt.format(new Date((epoch || serverNow()) * 1000));
}

export function dayLabel(epoch, now = serverNow()) {
  if (!epoch) return '时间待定';
  const target = dateKey(epoch);
  const today = dateKey(now);
  const tomorrow = dateKey(now + 86400);
  const yesterday = dateKey(now - 86400);
  const md = fmtMonthDay(epoch);
  if (target === today) return `今天 · ${md} ${weekdayCN(epoch)}`;
  if (target === tomorrow) return `明天 · ${md} ${weekdayCN(epoch)}`;
  if (target === yesterday) return `昨天 · ${md} ${weekdayCN(epoch)}`;
  return `${md} ${weekdayCN(epoch)}`;
}

export function fmtDuration(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

export function fmtCountdown(seconds) {
  const s = Math.max(0, Math.ceil(Number(seconds) || 0));
  if (s >= 86400) return `${Math.floor(s / 86400)} 天`;
  if (s >= 3600) return `${Math.floor(s / 3600)} 小时 ${Math.floor((s % 3600) / 60)} 分`;
  if (s >= 60) return `${Math.floor(s / 60)} 分 ${s % 60} 秒`;
  return `${s} 秒`;
}

export function fmtRelative(epoch, now = serverNow()) {
  if (!epoch) return '—';
  const diff = now - epoch;
  const abs = Math.abs(diff);
  const future = diff < 0;
  let text;
  if (abs < 10) text = future ? '即将' : '刚刚';
  else if (abs < 60) text = `${Math.floor(abs)} 秒`;
  else if (abs < 3600) text = `${Math.floor(abs / 60)} 分钟`;
  else if (abs < 86400) text = `${Math.floor(abs / 3600)} 小时`;
  else if (abs < 86400 * 7) text = `${Math.floor(abs / 86400)} 天`;
  else return fmtMonthDay(epoch);
  if (text === '即将' || text === '刚刚') return text;
  return future ? `${text}后` : `${text}前`;
}

export function fmtSignup(epoch, now = serverNow()) {
  if (!epoch) return '开放时间待定';
  const diff = epoch - now;
  if (diff > 0) {
    if (diff < 60) return '不到 1 分钟后开放';
    if (diff < 3600) return `${Math.ceil(diff / 60)} 分钟后开放`;
    if (dateKey(epoch) === dateKey(now)) return `今天 ${fmtTime(epoch)} 开放`;
    if (dateKey(epoch) === dateKey(now + 86400)) return `明天 ${fmtTime(epoch)} 开放`;
    return `${fmtMonthDay(epoch)} ${fmtTime(epoch)} 开放`;
  }
  const ago = -diff;
  if (ago < 60) return '刚刚开放';
  if (ago < 3600) return `已开放 ${Math.floor(ago / 60)} 分钟`;
  if (ago < 86400 && dateKey(epoch) === dateKey(now)) return `今天 ${fmtTime(epoch)} 已开放`;
  return `${fmtMonthDay(epoch)} ${fmtTime(epoch)} 开放`;
}

export function fmtClassTime(row) {
  if (!row) return '—';
  const start = row.start_ts;
  const raw = row.start_text || '';
  const timePart = raw.includes(' ') ? raw.split(' ').slice(1).join(' ') : '';
  if (!start) return raw || '时间待定';
  return `${fmtMonthDay(start)} ${weekdayCN(start)} ${timePart || fmtTime(start)}`;
}

export function fmtDateTime(epoch) {
  if (!epoch) return '—';
  return `${fmtMonthDay(epoch)} ${fmtTime(epoch)}`;
}

export function statusInfo(status) {
  switch (Number(status)) {
    case 1: return { label: '有余位', tone: 'green', dot: 'green' };
    case 2: return { label: '已报满', tone: 'orange', dot: 'orange' };
    case 3: return { label: '未开启', tone: 'blue', dot: 'blue' };
    case 4: return { label: '已结束', tone: 'gray', dot: 'gray' };
    default: return { label: '状态未知', tone: 'gray', dot: 'gray' };
  }
}

export function phaseInfo(phase) {
  switch (phase) {
    case 'waiting': return { label: '等待开放', tone: 'blue' };
    case 'grabbing': return { label: '抢课中', tone: 'green' };
    case 'confirming': return { label: '确认结果', tone: 'orange' };
    default: return { label: '准备中', tone: 'gray' };
  }
}

export function verdictInfo(verdict) {
  switch (verdict) {
    case 'ok': return { label: '有报名资格', tone: 'green' };
    case 'signed': return { label: '已报名', tone: 'green' };
    case 'full': return { label: '已满', tone: 'orange' };
    case 'queued': return { label: '排队中', tone: 'orange' };
    case 'closed': return { label: '已截止', tone: 'gray' };
    case 'no':
    case 'ineligible': return { label: '无资格', tone: 'red' };
    case 'active': return { label: '抢课中', tone: 'blue' };
    default: return { label: '未确认', tone: 'gray' };
  }
}

export function monitorPhaseInfo(phase, running) {
  if (!running) {
    if (phase === 'error') return { label: '启动失败', tone: 'red', dot: 'red' };
    return { label: '已停止', tone: 'gray', dot: 'gray' };
  }
  if (phase === 'starting') return { label: '正在启动', tone: 'orange', dot: 'orange' };
  return { label: '监控运行中', tone: 'green', dot: 'green' };
}

export function cleanNote(text) {
  return String(text || '')
    .replace(/[⠀-⣿]/g, '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function truncate(text, max = 40) {
  const s = String(text || '');
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function debounce(fn, wait = 180) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

export function capitalize(text) {
  const s = String(text || '');
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}
