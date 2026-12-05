/* 演示模式：只用于界面预览，绝不连接平台，也不会真正抢课。
   通过 ?demo=1 或 /preview 进入，所有页面顶部都有醒目的演示提示。 */
import { fmtMonthDay, fmtTime, weekdayCN } from './format.js';

const now = () => Date.now() / 1000;
const HOUR = 3600;
const DAY = 86400;
const T0 = now();

function bjNowOfDay(epoch) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(epoch * 1000));
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return Number(map.hour) * 3600 + Number(map.minute) * 60 + Number(map.second);
}

function atDayTime(dayOffset, hour, minute) {
  return T0 + dayOffset * DAY + hour * 3600 + minute * 60 - bjNowOfDay(T0);
}

function bjStamp(epoch) {
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).format(new Date(epoch * 1000));
  return parts;
}

function isoAt(epoch) {
  const s = bjStamp(epoch);
  return s.replace(' ', 'T');
}

function buildLecture({ uid, title, venue, level, status, capacity, signupNum, signupAt, startAt }) {
  const start = isoAt(startAt);
  const end = isoAt(startAt + 4500);
  return {
    uid, title, venue, level, status, capacity, signup_num: signupNum,
    remaining: Math.max(0, capacity - signupNum),
    weekday: ({ Sun: 7, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[
      new Date(startAt * 1000).toLocaleDateString('en-US', { timeZone: 'Asia/Shanghai', weekday: 'short' })
    ] || 0),
    start_raw: start,
    end_raw: end,
    signup_raw: isoAt(signupAt),
    start_ts: startAt,
    signup_ts: signupAt,
    start_text: `${start.slice(0, 10)} ${start.slice(11, 16)}-${end.slice(11, 16)}`,
    signup_text: isoAt(signupAt).slice(0, 16).replace('T', ' '),
  };
}

const lectures = [
  buildLecture({ uid: 'demo-1', title: '人工智能导论', venue: '四平路校区逸夫楼1楼报告厅', level: '校级',
    status: 1, capacity: 120, signupNum: 96, signupAt: T0 + 3 * 60, startAt: atDayTime(2, 18, 25) }),
  buildLecture({ uid: 'demo-2', title: '数据法治若干问题的思考', venue: '四平路校区逸夫楼报告厅', level: '院级',
    status: 1, capacity: 80, signupNum: 61, signupAt: T0 - 18 * 60, startAt: atDayTime(1, 14, 0) }),
  buildLecture({ uid: 'demo-3', title: '城市更新与空间治理', venue: '四平路校区建筑与城市规划学院B楼', level: '院级',
    status: 1, capacity: 60, signupNum: 58, signupAt: T0 + 26 * 60, startAt: atDayTime(1, 18, 30) }),
  buildLecture({ uid: 'demo-4', title: '苏绣鉴赏与实践', venue: '嘉定校区济人楼312', level: '校级',
    status: 3, capacity: 90, signupNum: 0, signupAt: T0 + 2 * HOUR, startAt: atDayTime(3, 15, 0) }),
  buildLecture({ uid: 'demo-5', title: '新能源汽车技术前沿', venue: '嘉定校区新能源汽车工程中心二楼报告厅', level: '校级',
    status: 2, capacity: 100, signupNum: 100, signupAt: T0 - 2 * HOUR, startAt: atDayTime(4, 18, 0) }),
  buildLecture({ uid: 'demo-6', title: '建筑遗产保护概论', venue: '四平路校区建筑与城市规划学院', level: '院级',
    status: 3, capacity: 75, signupNum: 0, signupAt: T0 + DAY + 2 * HOUR, startAt: atDayTime(5, 14, 0) }),
  buildLecture({ uid: 'demo-7', title: '量子信息科学导论', venue: '沪西校区第一教学楼101', level: '校级',
    status: 1, capacity: 150, signupNum: 39, signupAt: T0 + 5 * HOUR, startAt: atDayTime(2, 9, 0) }),
  buildLecture({ uid: 'demo-8', title: '碳中和与能源转型', venue: '嘉定校区机械与能源工程学院', level: '院级',
    status: 2, capacity: 90, signupNum: 90, signupAt: T0 + HOUR, startAt: atDayTime(3, 13, 30) }),
  buildLecture({ uid: 'demo-9', title: '科研伦理与学术规范', venue: '四平路校区中法中心报告厅', level: '校级',
    status: 4, capacity: 110, signupNum: 110, signupAt: T0 - 10 * DAY, startAt: atDayTime(-2, 18, 0) }),
  buildLecture({ uid: 'demo-10', title: '德语国家文化概览', venue: '四平路校区中德大楼报告厅', level: '院级',
    status: 1, capacity: 70, signupNum: 12, signupAt: T0 + DAY + 2 * HOUR, startAt: atDayTime(6, 15, 30) }),
  buildLecture({ uid: 'demo-11', title: '中国古典园林赏析', venue: '四平路校区建筑与城市规划学院', level: '院级',
    status: 3, capacity: 65, signupNum: 0, signupAt: T0 + 3 * HOUR, startAt: atDayTime(4, 18, 30) }),
  buildLecture({ uid: 'demo-12', title: '智能建造与未来工程', venue: '嘉定校区土木工程学院', level: '校级',
    status: 1, capacity: 200, signupNum: 175, signupAt: T0 + 45 * 60, startAt: atDayTime(7, 16, 0) }),
];

const demo = {
  running: true,
  startedAt: T0 - 754,
  attemptsBase: 34,
  attemptsAt: T0 - 9,
  probes: {
    'demo-3': { verdict: 'ok', message: '有报名资格，可以抢课', status: 0, has_code: true, at: T0 - 120, ttl: 1800 },
    'demo-5': { verdict: 'full', message: '已报满或名额释放中', status: 10, has_code: false, at: T0 - 300, ttl: 300 },
    'demo-8': { verdict: 'no', message: '不在本场可报名名单内', status: 3, has_code: false, at: T0 - 600, ttl: 1800 },
  },
  config: {
    session: {
      pg_asp_session_id: 'DEMO-SESSION-8c1f4e2a-0000-0000-0000-000000000000',
      pg_asp_weixin_code_id: 'DEMO-WEIXIN-CODE',
      token: 'DEMO-TOKEN',
    },
    authorization: 'Basic (演示数据)',
    poll_interval: 5,
    poll_jitter: { enabled: true, min: 1, max: 3 },
    grab_retry_interval: 0.5,
    startup_retry_interval: 60,
    target_weekdays: 'all',
    target_campus: '四平路校区',
    class_level_limit: { 校级: 2, 院级: 5 },
    grab_prepare_lead_seconds: 180,
    feishu: { webhook: 'https://open.feishu.cn/open-apis/bot/v2/hook/demo-preview', secret: '' },
    email: { smtp_server: 'smtp.163.com', smtp_port: 465, sender: '', sender_pwd: '', receiver: '' },
    terminal_fun: { enabled: true, sound: false, flash: false },
    log_path: './monitor.log',
  },
  records: [
    { course_uid: 'demo-3', course_name: '城市更新与空间治理', weekday: 2, class_level: '院级', grabbed: 1, grab_time: bjStamp(T0 - 3600) },
    { course_uid: 'demo-13', course_name: '工程实践与创新方法', weekday: 4, class_level: '校级', grabbed: 1, grab_time: bjStamp(T0 - DAY - 7200) },
    { course_uid: 'demo-8', course_name: '碳中和与能源转型', weekday: 3, class_level: '院级', grabbed: -1, grab_time: bjStamp(T0 - 2 * DAY) },
  ],
  events: [
    { kind: 'success', title: '抢课成功', detail: '[院级] 城市更新与空间治理', at: T0 - 3600 },
    { kind: 'notify', title: '通知已发送', detail: '[抢课成功] [院级] 城市更新与空间治理', at: T0 - 3599 },
    { kind: 'error', title: '终态失败', detail: '[院级] 碳中和与能源转型 已报满', at: T0 - 2 * DAY },
    { kind: 'info', title: '已启动监控', detail: '本轮扫描 6 门候选 · 已过滤 8 门', at: T0 - 754 },
  ],
  jobs: new Map(),
};

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function levelLimits() {
  return demo.config.class_level_limit || {};
}

function summary() {
  const byLevel = {};
  for (const record of demo.records) {
    const level = record.class_level || '未分级';
    byLevel[level] = byLevel[level] || { grabbed: 0, failed: 0 };
    if (record.grabbed === 1) byLevel[level].grabbed += 1;
    if (record.grabbed === -1) byLevel[level].failed += 1;
  }
  const grabbed = demo.records.filter((r) => r.grabbed === 1).length;
  const failed = demo.records.filter((r) => r.grabbed === -1).length;
  return { grabbed, failed, total: demo.records.length, by_level: byLevel };
}

function configSummary() {
  const limits = levelLimits();
  return {
    session_configured: true,
    notify: { feishu: true, email: false, feishu_signed: false },
    poll_interval: demo.config.poll_interval,
    poll_jitter: demo.config.poll_jitter,
    grab_retry_interval: demo.config.grab_retry_interval,
    startup_retry_interval: demo.config.startup_retry_interval,
    grab_prepare_lead_seconds: demo.config.grab_prepare_lead_seconds,
    target_weekdays: demo.config.target_weekdays,
    target_campus: demo.config.target_campus,
    class_level_limit: limits,
    log_path: demo.config.log_path,
    exists: true,
  };
}

function buildRow(row) {
  const snap = now();
  const rule = demo.config.target_weekdays;
  const campus = demo.config.target_campus;
  const limits = levelLimits();
  const weekdayOk = rule === 'all' || (Array.isArray(rule) && rule.includes(row.weekday));
  const campusOk = !campus || row.venue.includes(campus);
  const levelOk = !Object.keys(limits).length || row.level in limits;
  const blockers = [];
  if (!weekdayOk) blockers.push({ code: 'weekday', text: '上课日不在监控星期内' });
  if (!campusOk) blockers.push({ code: 'campus', text: `地点不含「${campus}」` });
  if (!levelOk) blockers.push({ code: 'level', text: `级别「${row.level || '未知'}」未开启限抢` });
  if (row.status === 2) blockers.push({ code: 'full', text: '当前已报满，等有人退课才可能释放名额' });
  if (row.status === 4) blockers.push({ code: 'ended', text: '讲座已结束' });
  if (row.status === 1 && row.remaining <= 0) blockers.push({ code: 'no_slots', text: '列表显示剩余名额为 0' });
  if (row.start_ts - 3600 <= snap) blockers.push({ code: 'deadline', text: '报名已截止（上课前 1 小时）' });
  const record = demo.records.find((r) => r.course_uid === row.uid);
  if (record?.grabbed === 1) blockers.push({ code: 'grabbed', text: '你已经抢到这门课' });
  if (record?.grabbed === -1) blockers.push({ code: 'failed', text: '曾被判定终态失败，监控不会重试' });
  if (limits[row.level] != null) {
    const got = summary().by_level[row.level]?.grabbed || 0;
    if (got >= limits[row.level]) {
      blockers.push({ code: 'limit', text: `${row.level}已达限抢上限 ${got}/${limits[row.level]}` });
    }
  }
  const probe = demo.probes[row.uid] || null;
  if (probe && ['no', 'closed', 'ineligible'].includes(probe.verdict)) {
    blockers.push({ code: 'ineligible', text: probe.message });
  }
  if (demo.running && ['demo-1', 'demo-2'].includes(row.uid)) {
    blockers.push({ code: 'active', text: '正在抢课中' });
  }
  return {
    ...clone(row),
    match: { weekday: weekdayOk, campus: campusOk, level: levelOk, target: weekdayOk && campusOk && levelOk },
    blockers,
    probe: clone(probe),
    grabbed: record?.grabbed === 1,
    failed: record?.grabbed === -1,
  };
}

function classTimeFor(uid) {
  const row = lectures.find((item) => item.uid === uid);
  if (!row) return '';
  const timePart = row.start_text.split(' ')[1] || '';
  return `${fmtMonthDay(row.start_ts)} ${weekdayCN(row.start_ts)} ${timePart}`;
}

function activeEntries() {
  if (!demo.running) return [];
  const snap = now();
  const attempts = demo.attemptsBase + Math.floor(Math.max(0, snap - demo.attemptsAt) / 2);
  return [
    {
      uid: 'demo-1',
      title: '[校级] 人工智能导论',
      level: '校级',
      remaining: 24,
      open_ts: T0 + 3 * 60,
      class_time: classTimeFor('demo-1'),
      venue: '四平路校区逸夫楼1楼报告厅',
      started_at: T0 - 100,
      updated_at: snap - 1,
      phase: 'waiting',
      attempts: 0,
      note: '已领到凭证码，等待报名开放',
      last_result: '',
    },
    {
      uid: 'demo-2',
      title: '[院级] 数据法治若干问题的思考',
      level: '院级',
      remaining: 19,
      open_ts: T0 - 18 * 60,
      class_time: classTimeFor('demo-2'),
      venue: '四平路校区逸夫楼报告厅',
      started_at: snap - 54,
      updated_at: snap,
      phase: 'grabbing',
      attempts,
      note: `第 ${attempts} 次冲锋 · 排队中，请稍候`,
      last_result: '排队中，请稍候',
    },
  ];
}

function state() {
  const snap = now();
  const recs = summary();
  const limits = {};
  for (const level of new Set([...Object.keys(levelLimits()), ...Object.keys(recs.by_level)])) {
    limits[level] = {
      limit: Number(levelLimits()[level] || 0),
      grabbed: recs.by_level[level]?.grabbed || 0,
      failed: recs.by_level[level]?.failed || 0,
    };
  }
  const active = activeEntries();
  const events = demo.events.map((e) => ({ ...e, at: e.at }));
  return {
    ok: true,
    now: snap,
    server_now: snap + 0.027,
    version: '1.0.0',
    demo: true,
    monitor: {
      running: demo.running,
      external: false,
      phase: demo.running ? 'monitoring' : 'stopped',
      pid: demo.running ? 4821 : null,
      started_at: demo.startedAt,
      uptime: demo.running ? snap - demo.startedAt : 0,
      exit_code: demo.running ? null : 0,
      error: '',
      output_tail: [],
      state_age: 0.4,
      config_stale: false,
    },
    session: { configured: true, valid: true, face: true, offset: 0.027, checked_at: snap - 2 },
    config: configSummary(),
    setup: { session: true, notify: true, selftest: 'success', config_exists: true, ready: true },
    scan: {
      at: snap - 2,
      counts: { 1: 6, 2: 2, 3: 3 },
      candidates: 6,
      active: active.length,
      filtered_cond: 8,
      filtered_elig: 1,
    },
    active,
    successes: [
      { uid: 'demo-3', title: '[院级] 城市更新与空间治理', level: '院级', class_time: classTimeFor('demo-3'), sign_up_time: bjStamp(T0 - 3660), venue: '四平路校区建筑与城市规划学院B楼', at: T0 - 3600, source: 'grab' },
    ],
    failures: [
      { uid: 'demo-8', title: '[院级] 碳中和与能源转型', level: '院级', reason: '提交时已满，下一轮继续', at: T0 - 2 * DAY },
    ],
    skips: [
      { msg: '[校级] 苏绣鉴赏与实践 跳过：地点不含「四平路校区」', at: snap - 30 },
      { msg: '[院级] 碳中和与能源转型 跳过：列表显示没有剩余名额（Capacity=90, SignupNum=90）', at: snap - 90 },
      { msg: '[校级] 科研伦理与学术规范 跳过：报名已截止（上课前 1 小时截止）', at: snap - 180 },
    ],
    events,
    activity: events,
    notify_last: { at: T0 - 3599, subject: '[抢课成功] [院级] 城市更新与空间治理', tried: true, ok: true, feishu: true, email: null },
    limits,
    records: recs,
    logs: { exists: true, mtime: snap },
    app: { version: '1.0.0', root: '(演示模式)', python: '3.12', platform: 'demo' },
  };
}

function addEvent(kind, title, detail) {
  demo.events.unshift({ kind, title, detail, at: now() });
  demo.events = demo.events.slice(0, 40);
}

function demoLogs() {
  const rows = [
    ['INFO', '✓ 会话有效，服务器时钟偏差 0.027s'],
    ['INFO', '开始监控: target_weekdays=all, target_campus=四平路校区, class_level_limit={\'校级\': 2, \'院级\': 5}, 扫描间隔=5s(+随机1~3s)'],
    ['INFO', '本轮扫描: 有余位=6 未开启=3 已报满=2 可抢=6 抢课中=2 已过滤=9(条件8/无资格1)'],
    ['INFO', '抢课进度 [院级] 数据法治若干问题的思考 已提交 34 次，最近返回: 排队中，请稍候'],
    ['INFO', '本轮扫描: 有余位=6 未开启=3 已报满=2 可抢=6 抢课中=2 已过滤=9(条件8/无资格1)'],
    ['INFO', '🎯 开始抢课：[校级] 人工智能导论（剩余 24 个名额，每 0.5s 提交一次）'],
  ];
  return rows.map(([level, text], index) => (
    `${bjStamp(T0 - (rows.length - index) * 6).slice(0, 19)} [${level}] ${text}`
  ));
}

export const demoApi = {
  state: async () => state(),
  health: async () => ({ ok: true, version: '1.0.0', running: demo.running, demo: true }),

  getConfig: async () => ({ ok: true, config: clone(demo.config), exists: true, summary: configSummary() }),

  saveConfig: async (config) => {
    demo.config = clone(config);
    addEvent('info', '配置已更新（演示）', '仅保存在本次预览中，不会写入磁盘');
    return { ok: true, config: clone(demo.config), summary: configSummary(), restart_required: demo.running };
  },

  startMonitor: async () => {
    if (!demo.running) {
      demo.running = true;
      demo.startedAt = now();
      demo.attemptsAt = now();
      addEvent('success', '监控已启动（演示）', '这是预览，不会访问平台或提交真实报名');
    }
    return { ok: true, monitor: state().monitor };
  },

  stopMonitor: async () => {
    demo.running = false;
    addEvent('info', '监控已停止（演示）', '演示模式下的所有操作都不会影响真实课程');
    return { ok: true, monitor: state().monitor };
  },

  restartMonitor: async () => {
    demo.running = true;
    demo.startedAt = now();
    demo.attemptsAt = now();
    addEvent('info', '监控已重启（演示）', '配置已重新载入');
    return { ok: true, monitor: state().monitor };
  },

  lectures: async () => {
    const rows = lectures.map(buildRow);
    rows.sort((a, b) => (a.signup_ts || 0) - (b.signup_ts || 0));
    return {
      ok: true, rows, fetched_at: now(), server_offset: 0.027, total: rows.length,
      demo: true,
    };
  },

  probe: async (uid) => {
    const existing = demo.probes[uid];
    if (existing) return { ok: true, probe: clone(existing) };
    const result = {
      verdict: 'ok', message: '有报名资格，可以抢课', status: 0, has_code: true,
      at: now(), ttl: 1800,
    };
    demo.probes[uid] = result;
    return { ok: true, probe: clone(result) };
  },

  records: async () => ({
    ok: true, records: clone(demo.records), summary: summary(),
  }),

  deleteRecord: async (uid) => {
    const count = demo.records.length;
    demo.records = demo.records.filter((r) => r.course_uid !== uid);
    return { ok: true, deleted: count - demo.records.length, summary: summary() };
  },

  clearRecords: async (scope) => {
    const before = demo.records.length;
    if (scope === 'grabbed') demo.records = demo.records.filter((r) => r.grabbed !== 1);
    else if (scope === 'failed') demo.records = demo.records.filter((r) => r.grabbed !== -1);
    else demo.records = [];
    return { ok: true, deleted: before - demo.records.length, summary: summary() };
  },

  logs: async () => {
    const lines = demoLogs();
    return { ok: true, exists: true, lines, size: 18324, mtime: now(), truncated: false };
  },

  monitorOutput: async () => ({ ok: true, exists: true, lines: ['[webui-monitor] 演示模式：不启动子进程'], size: 32, mtime: now() }),

  startJob: async (kind) => {
    const id = `${kind}-demo-${Date.now()}`;
    demo.jobs.set(id, { kind, startedAt: now() });
    addEvent('info', kind === 'selftest' ? '开始链路自检（演示）' : '发送测试通知（演示）', '预览不会产生真实请求');
    return { ok: true, job: { id, kind, status: 'running', exit_code: null, output: [], started_at: now(), ended_at: null } };
  },

  job: async (id) => {
    const job = demo.jobs.get(id);
    if (!job) return { ok: true, job: { id, status: 'failed', output: ['演示任务不存在'], exit_code: 1 } };
    const elapsed = now() - job.startedAt;
    const running = elapsed < 1.6;
    const output = job.kind === 'selftest'
      ? [
        '========================================================',
        '同济高等讲堂 抢课链路自检',
        '  [OK] 会话登录态',
        '  [INFO] 登录 token: 已配置（演示）',
        '  [OK] 人脸采集 (报名前置条件)',
        '  [OK] 讲座详情接口',
        '  [OK] 领取凭证码接口 (状态: 可报名)',
        '  [OK] 查询报名状态接口',
        '  [SKIP] 提交报名接口：当前无「未开启报名」的课，暂无法安全测通',
        '========================================================',
        '结论: 全部通过（演示数据）',
      ]
      : [
        '飞书 webhook: 已配置（演示）',
        '飞书 secret : 未配置（安全设置为关键词时属正常）',
        '邮件通道    : 未配置',
        '结果: {\'tried\': True, \'ok\': True, \'feishu\': True, \'email\': None}',
      ];
    return {
      ok: true,
      job: {
        id, kind: job.kind, status: running ? 'running' : 'success',
        exit_code: running ? null : 0, output: running ? output.slice(0, 3) : output,
        started_at: job.startedAt, ended_at: running ? null : job.startedAt + 1.6,
      },
    };
  },

  jobs: async () => ({ ok: true, selftest: null, notify: null }),
};

export function isDemoMode() {
  const query = new URLSearchParams(location.search);
  if (query.get('demo') === '1') return true;
  if (window.GDJT_DEMO === true) return true;
  return location.pathname.endsWith('/preview') || location.pathname.endsWith('/preview.html');
}

export function fmtRowTime(row) {
  return `${fmtMonthDay(row.start_ts)} ${weekdayCN(row.start_ts)} ${fmtTime(row.start_ts)}`;
}
