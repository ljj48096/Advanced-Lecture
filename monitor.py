#!/usr/bin/env python3
"""同济高等讲堂 监控 + 自动抢课系统

按 config.json 的 target_weekdays / target_campus / class_level_limit 筛选课程，
再用 SetCredentials 探测报名资格：
  - 不匹配筛选条件、或无报名资格的课程不计入统计，只汇总到「已过滤」
  - 到达报名开放时间(TimeSigningUp, 以服务器时钟为准) -> 自动抢课
  - 不做冷却：只要课程还可抢，每轮扫描都会重新发一次抢课请求
  - 抢课线程内每 grab_retry_interval(默认 0.5s) 提交一次，直到抢到/没余位/终态失败
  - 抢课成功 -> 发邮件通知，并停止监控该课程，继续监控其余课程
  - 提交时发现已报满 -> 当作「没有余位」继续监控，不标记失败
状态持久化到 SQLite (course_status.db)，日志写入 monitor.log。

用法: python monitor.py
"""
import json
import logging
import os
import random
import re
import shutil
import sys
import threading
import time
import unicodedata
from datetime import datetime

from gdjt_client import GdjtClient, HttpError, SessionExpired
import db
import notify

CONFIG_PATH = "config.json"
# 提交接口返回「已满」类提示：说明名额已被抢光，按「没有余位」继续监控，
# 不标记失败、也不冷却——等有人退课释放名额后还能再抢。
FULL_KEYWORDS = ("满",)
# 其他终态错误（资格/人脸/重复报名等），标记失败后不再重试。
TERMINAL_KEYWORDS = ("已报名", "存在", "不能", "无权", "人脸", "超过", "无效时间")
# 限流类提示：只放缓节奏，不算失败，更不能标记终态（否则一次限流就永久放弃这门课）
RATE_LIMIT_KEYWORDS = ("频繁", "过快", "稍后", "冷却")
# 凭证码失效类提示：服务端让你「重新进入详情页」= SetCredentials 重新领码。
# 复用同一个 code 会一直被拒，必须换新码再提交。
CODE_INVALID_KEYWORDS = ("重新进入详情页", "重新进入", "刷新页面", "重新获取", "凭证")
MAX_CODE_REFRESHES = 4     # 连续重新领码这么多次仍被拒，说明是服务端真实拒绝，本轮放弃

# 「成功但没拿到凭证码」多半是已满，资格探测的判定结果缓存这么久再重探。
# 注意：这只是资格探测的缓存，不影响抢课——抢课不做任何冷却，每轮都会尝试。
NO_CODE_TTL = 300

# 单个抢课线程最长连续提交多久；超时后交给下一轮扫描重新起线程。
GRAB_MAX_SECONDS = 180

# 提交成功后等待服务端确认的最长时间（新版平台是「先排队、后出结果」）。
# 新版前端：前 9 次每 3 秒查一次 GetSginInTime，之后每 5 秒，最多等 100 秒。
SIGNUP_CONFIRM_SECONDS = 100

# 凭证码会过期（实测一分钟到几分钟不等）；临近开放这么久时重新领一次，保证提交时仍有效。
CODE_REFRESH_LEAD_SECONDS = 20

# 报名截止时间 = 上课时间 - 1 小时（新版前端统一按此判断）。
SIGNUP_DEADLINE_LEAD_SECONDS = 3600

# SetCredentials 新版返回的 data.status 含义（此时顶层 state 恒为 success）
CRED_STATUS_TEXT = {
    0: "可报名",
    1: "仅限研究生（当前为本科）",
    2: "身份不在可报名范围",
    3: "不在本场可报名名单内",
    4: "仅限研究生（当前身份非研究生）",
    5: "报名已截止",
    6: "本场不支持线上报名",
    7: "无报名资格",
    8: "排队中",
    9: "已报名",
    10: "已报满",
    11: "名额释放中",
}

# 启动时会话检查遇到服务端 5xx / 网络异常时的重试间隔（可用 config 的 startup_retry_interval 覆盖）。
STARTUP_RETRY_SECONDS = 60


def looks_like_stale_session(e):
    """服务端 5xx 且响应体为空：平台内部异常（旧版对过期会话也这么返回）。

    新版平台对过期/未登录会话改回 HTTP 401，由 SessionExpired 单独处理；
    这里的 5xx 提示只用于「平台故障/维护」场景。
    """
    return isinstance(e, HttpError) and e.code >= 500 and not (e.body or b"").strip()


def classify_credentials(sc):
    """解析 SetCredentials 的返回，得到 (verdict, code, message)。

    verdict:
      ok          有凭证码，可以报名
      signed      已经报过名
      full        已满 / 名额释放中（等余位）
      queued      排队中（之前提交的请求还在处理）
      closed      报名已截止
      ineligible  无报名资格（身份/名单/不支持线上）
      unknown     结果无法判断（多半是临时错误）
    """
    data = sc.get("data") or {}
    status = data.get("status")
    code = (data.get("code") or "").strip()
    msg = str(data.get("message") or sc.get("msg") or "").strip()

    # 旧版后端：没有 status，只能看 code / msg
    if status is None:
        if sc.get("state") != "success":
            if any(k in msg for k in PROBE_TRANSIENT):
                return "unknown", "", msg
            if any(k in msg for k in PROBE_FULL):
                return "full", "", msg
            return "ineligible", "", msg
        if code:
            return "ok", code, msg
        if any(k in msg for k in PROBE_ALREADY):
            return "signed", "", msg
        return "full", "", msg or "未发放凭证码"

    if status == 0:
        return ("ok", code, msg) if code else ("full", "", msg or "未发放凭证码")
    if status == 9:
        return "signed", "", msg or CRED_STATUS_TEXT[9]
    if status in (8, 11):
        return "queued", "", msg or CRED_STATUS_TEXT[status]
    if status == 10:
        return "full", "", msg or CRED_STATUS_TEXT[10]
    if status == 5:
        return "closed", "", msg or CRED_STATUS_TEXT[5]
    if status in (1, 2, 3, 4, 6, 7):
        return "ineligible", "", msg or CRED_STATUS_TEXT.get(status, "")
    # 未知状态：有码就当可报，否则按「暂时不可报」处理
    return ("ok", code, msg) if code else ("full", "", msg or f"status={status}")


# 日志去重：key -> 上次已提示的消息。同一条消息只打一次，内容变了才再打。
_noted = {}
_start_logged = {}   # uid -> 上次打印「开始抢课」的时间


def note_once(key, log, msg):
    """同一条消息只提示一次（状态变化后内容不同，会再次提示）。"""
    if _noted.get(key) == msg:
        return
    _noted[key] = msg
    log.info("%s", msg)


def note_grab_start(uid, log, msg, gap=60):
    """同一门课 60 秒内只打印一次「开始抢课」，避免每轮扫描刷屏。"""
    now = time.time()
    if now - _start_logged.get(uid, 0) < gap:
        return
    _start_logged[uid] = now
    log.info("%s", msg)


def note_full(uid, title, reason, log):
    """同一种「已满」原因只提示一次，原因变了再提示。"""
    note_once((uid, "full"), log, f"{title} {reason}，下一轮继续尝试")


def bell():
    """终端响一声（需 config 里 terminal_fun.sound 打开）。"""
    if not _FUN["sound"]:
        return
    try:
        sys.stdout.write("\a")
        sys.stdout.flush()
    except Exception:
        pass


def flash_times(n=3):
    """终端整屏反色闪烁（需 terminal_fun.flash；多数现代终端支持）。"""
    if not (_FUN["flash"] and COLOR_ENABLED):
        return
    try:
        for _ in range(n):
            sys.stdout.write("\033[?5h")
            sys.stdout.flush()
            time.sleep(0.12)
            sys.stdout.write("\033[?5l")
            sys.stdout.flush()
            time.sleep(0.12)
    except Exception:
        pass


# ANSI Shadow 字体的 SUCCESS（纯 ASCII 宽度 56 列，80 列终端也放得下）
SUCCESS_ART = (
    "███████╗██╗   ██╗ ██████╗ ██████╗███████╗███████╗███████╗",
    "██╔════╝██║   ██║██╔════╝██╔════╝██╔════╝██╔════╝██╔════╝",
    "███████╗██║   ██║██║     ██║     █████╗  ███████╗███████╗",
    "╚════██║██║   ██║██║     ██║     ██╔══╝  ╚════██║╚════██║",
    "███████║╚██████╔╝╚██████╗╚██████╗███████╗███████╗███████║",
    "╚══════╝ ╚═════╝  ╚═════╝ ╚═════╝╚══════╝╚══════╝╚══════╝",
)


# 启动开场图：40 列 × 20 行盲文点阵（Braille 字符按单宽渲染，80 列终端放得下）。
# 原样保留空格与换行，不要自动折行或 strip。
SPLASH_ART = (
    "⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣝⡻⢿⣿⣿⣿⣿⣿⣿⣿⣿",
    "⣿⣿⣿⡿⠿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣦⠙⢿⣿⣿⣿⣿⣿⣿",
    "⣿⣿⣿⣿⠀⢸⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣷⣄⠙⢿⣿⣿⣿⣿",
    "⣿⣿⠟⠋⢠⣾⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣆⠀⠻⣿⣿⣿",
    "⡿⠁⠀⠀⠀⠈⠻⣿⣿⣿⣿⣿⣿⣿⣿⠟⠛⣿⣿⣿⣿⣿⣿⣿⣿⣿⠛⠛⢻⣿⣿⣿⣿⣿⣿⡄⠀⠘⣿⣿",
    "⡇⠀⢠⣾⣿⣿⣶⣿⣄⠹⣿⣿⣿⣿⣿⣷⣶⠌⠛⣋⣭⣅⢀⣩⣿⣿⣿⣶⡦⢙⣋⠉⣩⣿⠟⣁⠀⠀⢹⣿",
    "⣿⠀⠈⣿⣿⣿⣿⣿⠟⣠⣶⣶⡆⣤⣿⡿⠋⣴⣿⣿⣿⡇⣾⣿⣿⣿⠟⠁⣴⣿⡟⣸⣿⠃⣼⢟⡀⠀⣼⣿",
    "⣿⠀⠀⣿⣿⣿⠟⠁⣾⣿⣿⡿⣸⣿⡿⠁⠀⣿⣿⣿⡿⢸⣿⣿⣿⠏⠀⢸⣿⣿⢃⣿⣿⠈⠁⣾⣿⠀⣿⣿",
    "⣿⠀⠀⣿⣿⠁⣠⣤⡈⢿⣿⡇⣿⡿⠁⣤⡀⠘⢿⣿⠇⣿⣿⣿⠇⠀⣄⡈⠻⠟⢘⣿⡿⠀⠀⢹⣿⢀⣿⣿",
    "⣿⠀⠀⣿⡇⠀⣿⣿⣷⣦⡤⣰⣿⠃⠀⣿⣿⣶⣶⡄⣰⣿⣿⠏⠀⣸⣿⣿⣶⢆⣾⣿⣧⠀⠀⠀⢿⣾⣿⣿",
    "⣿⠀⢰⣿⠀⠀⣿⣿⣿⣿⢃⣿⣿⠀⠀⣿⣿⣿⣿⠇⣿⣿⡿⠀⠀⣿⣿⣿⣿⢸⣿⣿⣿⠀⢸⡀⠸⣿⣿⣿",
    "⡇⠀⣾⣿⡆⠀⠹⣿⣿⡟⣼⣿⣿⣇⠀⠈⢿⣿⡿⢰⣿⣿⡇⠀⠀⢻⣿⣿⡇⣾⣿⣿⣿⠀⢸⡇⠀⢻⣿⣿",
    "⡇⠀⠹⣿⣿⣄⠀⠈⠛⠡⣿⣿⣿⣿⣆⠀⠀⠉⠃⠸⣿⣿⣷⠀⠀⠀⢉⡉⢀⣠⣤⣌⢿⠀⢸⡇⠀⢸⣿⣿",
    "⣷⡀⠀⠙⠿⠿⠛⠂⠀⠰⣶⣦⡈⣿⣿⡆⠀⣷⢀⣄⡈⠛⣿⣦⠀⠰⣿⡇⣾⣿⣿⣿⡄⠀⣼⠇⢀⣿⣿⣿",
    "⣿⣷⣄⠀⠀⠸⣿⣿⢠⣶⣿⣿⡇⠉⣉⠁⠀⠉⣸⣿⣿⡆⢸⣿⣧⠀⠈⢠⣿⣿⣿⣿⠃⣰⠏⠀⣼⣿⣿⣿",
    "⣿⣿⣿⣦⡀⠀⠀⠁⠸⣿⣿⠏⣠⡄⢹⣿⣦⢠⣿⣿⣿⣿⡀⠛⣡⣴⡇⣼⣿⣿⡿⠃⠀⠁⣠⣾⣿⣿⣿⣿",
    "⣿⣿⣿⣿⣿⣆⠀⠀⠀⠀⠀⠰⠿⣷⠀⠿⠇⢼⣿⣿⣿⠟⣠⠘⢿⣿⠃⠛⠛⠁⠀⠀⣠⣾⣿⣿⣿⣿⣿⣿",
    "⣿⣿⣿⣿⣿⣿⣠⣦⣄⡀⠀⠀⠀⠀⠀⠀⠀⠈⠉⠁⠀⠈⠁⠀⠀⠀⠀⠀⠀⣀⣴⣾⣿⣿⣿⣿⣿⣿⣿⣿",
    "⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣷⣶⣤⣤⣤⠀⣀⣀⣀⣀⣀⣀⣀⣀⡄⢠⣴⣶⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿",
    "⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣴⣿⣿⣿⣿⣿⣿⣿⣿⣷⣾⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿",
)


def _splash_supported():
    """打印前的检测：当前 stdout 的编码能表示这些字符、且终端宽度够（不确定时按够算）。"""
    text = "\n".join(SPLASH_ART)
    enc = getattr(sys.stdout, "encoding", None) or "utf-8"
    try:
        text.encode(enc)
    except (UnicodeEncodeError, LookupError):
        return False
    try:
        if sys.stdout.isatty():
            w = _term_width()
            if w and w < max(len(ln) for ln in SPLASH_ART):
                return False
    except Exception:
        pass
    return True


def splash():
    """每次启动输出开场图：先检测，再另起一行原样打印。写不出来时静默跳过，不影响主流程。"""
    block = "\n" + "\n".join(SPLASH_ART) + "\n\n"
    try:
        if _splash_supported():
            sys.stdout.write(block)
            sys.stdout.flush()
            return True
        if not sys.stdout.isatty():
            # 重定向到文件/管道时编码常是 GBK，写不出盲文点阵：直接补 UTF-8 字节，保留图形
            buf = getattr(sys.stdout, "buffer", None)
            if buf is not None:
                sys.stdout.flush()
                buf.write(block.encode("utf-8"))
                buf.flush()
                return True
    except Exception:
        pass
    return False


def success_banner(log, title, wd_cn, class_time, sign_up_time, venue):
    """抢课成功时打一个醒目的横幅（彩色大字 + 关键信息），可选响铃/闪烁。"""
    bell()
    flash_times()
    detail = [
        f"课程：{title}",
        f"上课时间：{class_time}（{wd_cn}）",
        f"报名时间：{sign_up_time}",
        f"地点：{venue}",
        "继续监控其他符合条件课程",
    ]
    style = _STYLE["bold_green"]
    if _FUN["enabled"] and dash_ok() and _term_width() >= 64:
        _print_block([""] + list(SUCCESS_ART) + [""] +
                     [f"  {ln}" for ln in detail] + [""], style)
    else:
        _print_block([""] + ["=" * 56, "🎉 抢课成功：" + title] +
                     [f"   {ln}" for ln in detail] + ["=" * 56, ""], style)
    # 文件日志留一条记录（控制台已由上面的横幅代替）
    log.info("🎉 抢课成功：%s | %s | %s | %s", title, class_time, sign_up_time, venue)


def log_limit_progress(cfg, log):
    """打印各级别「已抢/上限」，方便判断为什么某些课被跳过。"""
    lim = cfg.get("class_level_limit") or {}
    if not lim:
        return
    parts = [f"{lv} {db.count_grabbed_by_level(lv)}/{n}" for lv, n in lim.items()]
    log.info("级别限抢进度: %s", ", ".join(parts))


def relax_console_encoding():
    """GBK 控制台遇到 🎉/★ 等字符会抛 UnicodeEncodeError，改成替换为 ? 不报错。"""
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(errors="replace")
        except Exception:
            pass


def load_config():
    with open(CONFIG_PATH, encoding="utf-8") as f:
        return json.load(f)


def make_client(cfg):
    session = cfg.get("session") or {}
    return GdjtClient(
        session_id=session["pg_asp_session_id"],
        weixin_code_id=session.get("pg_asp_weixin_code_id", ""),
        token=session.get("token") or cfg.get("token", ""),
    )


def _display_width(text):
    """终端显示宽度：中文/全角按 2 列算，避免状态行残留。"""
    return sum(2 if unicodedata.east_asian_width(ch) in ("W", "F") else 1 for ch in text)


def _fit(text, width):
    """按终端显示宽度截断，避免长行折行导致面板行数算错。"""
    if _display_width(text) <= width:
        return text
    out, w = [], 0
    for ch in text:
        cw = 2 if unicodedata.east_asian_width(ch) in ("W", "F") else 1
        if w + cw > width - 1:
            break
        out.append(ch)
        w += cw
    return "".join(out) + "…"


def _term_width():
    try:
        return max(20, shutil.get_terminal_size((100, 20)).columns)
    except Exception:
        return 100


# ---------- 终端趣味化：图标 / 旋转光标 / 倒计时进度条 / 大字横幅 ----------
# config 里可关:  "terminal_fun": {"enabled": true, "sound": false, "flash": false}
# enabled=false 时输出退回纯文本，不影响抢课逻辑；sound/flash 默认关闭（半夜别被吓一跳）。
_FUN = {"enabled": True, "sound": False, "flash": False}


def init_fun(cfg):
    """读取 config 的 terminal_fun；兼容直接写 true/false 的简写。"""
    raw = cfg.get("terminal_fun")
    if isinstance(raw, bool):
        _FUN["enabled"] = raw
        return _FUN
    if isinstance(raw, dict):
        for k in ("enabled", "sound", "flash"):
            if k in raw:
                _FUN[k] = bool(raw[k])
    return _FUN


_ICONS = {"scan": "🔍", "wait": "⏳", "grab": "🎯", "ok": "✅", "warn": "⚠️"}


def _tag(kind, text):
    """给一行文字加状态图标；趣味化关闭时原样返回（不留多余空格）。"""
    ic = _ICONS.get(kind, "") if _FUN["enabled"] else ""
    return f"{ic} {text}" if ic else text


_SPINNER = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"
_spin_i = 0


def spin():
    """下一次旋转光标（每次调用前进一格）。趣味化关闭时返回空串。"""
    global _spin_i
    if not _FUN["enabled"]:
        return ""
    ch = _SPINNER[_spin_i % len(_SPINNER)]
    _spin_i += 1
    return ch


def _cjk_console():
    """CJK 代码页的老式控制台（GBK/Big5 等）可能把 █░ 当双宽渲染：连进度条都能撑破面板行宽。

    现代终端（Windows Terminal / VSCode / iTerm 等）一律按单宽渲染，不受码页影响。
    """
    if os.name != "nt":
        return False
    if os.environ.get("WT_SESSION") or os.environ.get("TERM_PROGRAM"):
        return False
    try:
        import ctypes
        return ctypes.windll.kernel32.GetConsoleOutputCP() in (936, 932, 949, 950)
    except Exception:
        return False


_BAR_FILL, _BAR_EMPTY = ("#", "-") if _cjk_console() else ("█", "░")


def bar(frac, width=12):
    """按比例画进度条。趣味化关闭时返回空串。"""
    if not _FUN["enabled"]:
        return ""
    frac = max(0.0, min(1.0, frac))
    filled = int(frac * width + 0.5)
    return _BAR_FILL * filled + _BAR_EMPTY * (width - filled)


def fmt_remain(sec):
    """剩余秒数 -> '02:14' / ' 7s'。"""
    sec = max(0, int(sec + 0.5))
    return f"{sec // 60:02d}:{sec % 60:02d}" if sec >= 60 else f"{sec:2d}s"


def wait_line(title, remain, total, note=""):
    """「等待开放」那一行：倒计时 + 进度条 + 旋转光标。"""
    if not _FUN["enabled"]:
        tail = f"{title} {note}" if note else title
        return f"{tail} 等待开放 {max(0.0, remain):.0f}s"
    frac = 0.0 if total <= 0 else max(0.0, min(1.0, 1.0 - remain / total))
    tail = f"{_tag('wait', title)}"
    if note:
        tail += f" · {note}"
    return (f"{tail}  {fmt_remain(remain)}  {bar(frac)} "
            f"{int(frac * 100):3d}%  {spin()}")


def scan_panel(status):
    """面板第一行：沿用原来的统计结构，只在前面加个图标。

    返回 None 表示调用方退回纯文本统计。
    """
    if not _FUN["enabled"]:
        return None
    return _tag("scan", status)


def _print_block(lines, style=""):
    """直接写 stdout（不走 logging），避免 ASCII 大字被时间戳前缀破坏。"""
    with dash_suspended:
        for ln in lines:
            if COLOR_ENABLED and style:
                sys.stdout.write(f"{style}{ln}{_RESET}\n")
            else:
                sys.stdout.write(ln + "\n")
        sys.stdout.flush()


# ---------- 控制台面板：第一行扫描统计 + 下方「正在抢的课」原地刷新 ----------
# 日志照常在面板上方逐行打印；写日志前先擦掉面板，写完再重绘，面板始终贴在底部。

_dash_lock = threading.RLock()
_DASH = {"ok": None, "status": "", "grabs": {}, "drawn": 0, "suspended": False}


def dash_ok():
    """终端是否支持原地刷新的面板；不支持（如重定向到文件）就退回逐行输出。"""
    if _DASH["ok"] is None:
        try:
            _DASH["ok"] = sys.stdout.isatty() and _enable_ansi()
        except Exception:
            _DASH["ok"] = False
    return bool(_DASH["ok"])


def _to_panel_top(drawn):
    """把光标移回面板第一行的行首。

    面板最后一行末尾没有换行符，光标就停在第 drawn 行上，所以只需上移 drawn-1 行。
    上移 drawn 行会多退一行，把面板上方的日志吃掉——这正是早期版本「吃信息」的原因。
    """
    return (f"\033[{drawn - 1}A" if drawn > 1 else "") + "\r"


def _dash_render():
    """擦掉旧面板后在原位重绘（调用方需持锁）。"""
    if not dash_ok() or _DASH["suspended"]:
        return
    width = _term_width() - 1
    lines = []
    if _DASH["status"]:
        lines.append(_fit(_DASH["status"], width))
    for text in _DASH["grabs"].values():
        lines.append(_fit(text, width))
    buf = _to_panel_top(_DASH["drawn"]) if _DASH["drawn"] else ""
    buf += "\033[J"                              # 从面板顶部清到屏幕末尾，不留残字
    if lines:
        buf += "\n".join(lines)
    _DASH["drawn"] = len(lines)
    sys.stdout.write(buf)
    sys.stdout.flush()


def dash_erase():
    """擦掉面板（写日志/打印横幅前调用）。"""
    with _dash_lock:
        if not dash_ok() or not _DASH["drawn"]:
            return
        sys.stdout.write(_to_panel_top(_DASH["drawn"]) + "\033[J")
        sys.stdout.flush()
        _DASH["drawn"] = 0


def dash_status(text):
    """更新面板第 1 行：本轮扫描统计。"""
    with _dash_lock:
        _DASH["status"] = text
        _dash_render()


def dash_grab(uid, text):
    """更新面板中某门课的一行：已存在就原地改写次数，不再新开一行。"""
    with _dash_lock:
        _DASH["grabs"][uid] = text
        _dash_render()


def dash_grab_done(uid):
    """抢课线程结束，移除该行。"""
    with _dash_lock:
        _DASH["grabs"].pop(uid, None)
        _dash_render()


class _DashSuspend:
    """打印横幅等多行内容时暂停面板，结束后重绘。"""

    def __enter__(self):
        dash_erase()
        with _dash_lock:
            _DASH["suspended"] = True
        return self

    def __exit__(self, *exc):
        with _dash_lock:
            _DASH["suspended"] = False
            _dash_render()
        return False


dash_suspended = _DashSuspend()


class ConsoleFilter(logging.Filter):
    """面板里已经显示的内容（本轮扫描 / 抢课进度）不再逐行刷到终端。"""

    QUIET = ("本轮扫描", "抢课进度")

    def filter(self, record):
        if not dash_ok():            # 非终端（重定向到文件）照常输出
            return True
        msg = record.getMessage()
        return not any(k in msg for k in self.QUIET)


class ConsoleLogHandler(logging.StreamHandler):
    """写日志前擦掉面板、写完重绘，避免日志和面板挤在同一行。"""

    def emit(self, record):
        with _dash_lock:          # 整段持锁：防止别的线程在擦除和写日志之间插进来重绘
            dash_erase()
            try:
                super().emit(record)
            finally:
                _dash_render()


# ---------- 控制台彩色日志（只影响终端，文件日志保持纯文本）----------

def _enable_ansi():
    """让 Windows 控制台支持 ANSI 转义；失败则退回无色输出。"""
    if os.name != "nt":
        return True
    ok = False
    try:
        import ctypes
        kernel32 = ctypes.windll.kernel32
        for std in (-11, -12):                       # STDOUT / STDERR
            handle = kernel32.GetStdHandle(std)
            mode = ctypes.c_uint32()
            if kernel32.GetConsoleMode(handle, ctypes.byref(mode)):
                ok = bool(kernel32.SetConsoleMode(handle, mode.value | 0x0004)) or ok
    except Exception:
        return False
    return ok


# 日志输出到终端才加色（StreamHandler 默认写 stderr）；尊重 NO_COLOR 约定
COLOR_ENABLED = (sys.stderr.isatty() and "NO_COLOR" not in os.environ and _enable_ansi())

_RESET = "\033[0m"
_STYLE = {
    "bold_green": "\033[1;32m",
    "green": "\033[32m",
    "red": "\033[1;31m",
    "yellow": "\033[33m",
    "cyan": "\033[36m",
}

# 关键字 -> 颜色；按长度倒序参与正则，保证长词优先匹配
_KEYWORDS = {
    "抢课成功": "bold_green",
    "会话有效": "green",
    "已报满": "yellow",
    "已满": "yellow",
    "未取得凭证": "yellow",
    "到点": "cyan",
    "失败": "red",
    "异常": "red",
    "失效": "red",
}
_KEYWORD_RE = re.compile("|".join(
    re.escape(k) for k in sorted(_KEYWORDS, key=len, reverse=True)))

_LEVEL_STYLE = {
    logging.WARNING: "\033[33m",
    logging.ERROR: "\033[1;31m",
    logging.CRITICAL: "\033[1;31m",
}


def _highlight(text):
    """给消息里的关键字上色（未启用颜色时原样返回）。"""
    if not COLOR_ENABLED:
        return text
    return _KEYWORD_RE.sub(
        lambda m: _STYLE[_KEYWORDS[m.group(0)]] + m.group(0) + _RESET, text)


class ConsoleFormatter(logging.Formatter):
    """控制台专用格式：级别与关键字上色；复制记录，不影响文件日志。"""

    def format(self, record):
        rec = logging.makeLogRecord(record.__dict__)
        rec.msg, rec.args = _highlight(record.getMessage()), ()
        text = super().format(rec)
        style = _LEVEL_STYLE.get(record.levelno)
        if COLOR_ENABLED and style:
            text = text.replace(f"[{record.levelname}]",
                                f"{style}[{record.levelname}]{_RESET}", 1)
        return text


def setup_logging(log_path):
    logger = logging.getLogger("monitor")
    logger.setLevel(logging.INFO)
    if not logger.handlers:
        fmt = logging.Formatter("%(asctime)s [%(levelname)s] %(message)s", "%Y-%m-%d %H:%M:%S")
        fh = logging.FileHandler(log_path, encoding="utf-8")
        fh.setFormatter(fmt)
        sh = ConsoleLogHandler()
        sh.setFormatter(ConsoleFormatter("%(asctime)s [%(levelname)s] %(message)s",
                                         "%Y-%m-%d %H:%M:%S"))
        sh.addFilter(ConsoleFilter())
        logger.addHandler(fh)
        logger.addHandler(sh)
    return logger


def safe_weekday(s):
    """'2026-10-19T09:30:00' -> 1..7 (1=周一), 解析失败返回 0"""
    try:
        return datetime.fromisoformat(s.strip()).weekday() + 1
    except Exception:
        return 0


def parse_dt(s):
    """解析接口时间字符串；兼容 7 位微秒（python 最多 6 位）。失败返回 None。"""
    s = (s or "").strip()
    if not s:
        return None
    try:
        return datetime.fromisoformat(s)
    except ValueError:
        try:
            return datetime.fromisoformat(s[:26] + s[27:] if len(s) > 26 else s)
        except ValueError:
            return None


def format_class_time(start, end):
    """上课时间：'2026-10-30T18:25:00' + '...T19:30:00' -> '2026-10-30 18:25-19:30'

    跨天则保留完整日期；解析失败时退回原始字符串，保证邮件里总有内容。
    """
    s = parse_dt(start)
    if not s:
        return (start or "").strip()
    txt = s.strftime("%Y-%m-%d %H:%M")
    e = parse_dt(end)
    if e:
        if e.date() == s.date():
            txt += "-" + e.strftime("%H:%M")
        else:
            txt += " ~ " + e.strftime("%Y-%m-%d %H:%M")
    return txt


def weekday_cn(wd):
    return {1: "周一", 2: "周二", 3: "周三", 4: "周四", 5: "周五", 6: "周六", 7: "周日"}.get(wd, f"星期{wd}")


def with_level(name, level):
    """给课程名加级别前缀，如 '[校级] 课程A'；无级别则原样返回。"""
    return f"[{level}] {name}" if level else name


def notify_success(cfg, log, title, class_time, sign_up_time, venue):
    """抢课成功后发通知：飞书优先、邮件兜底；都发不出去时用横幅醒目提示。

    SMTP 在公司/校园网络里常被网关拦掉（连接能建立但收不到服务器问候），
    飞书 webhook 走 443，通常不受影响。通知失败不影响抢课结果本身。
    """
    body = (f"课程：{title}\n"
            f"上课时间：{class_time}\n"
            f"报名时间：{sign_up_time}\n"
            f"地点：{venue}")
    try:
        res = notify.send_all(cfg, f"[抢课成功] {title}", body, log)
    except Exception as e:
        log.error("通知异常: %s", e)
        res = {"tried": True, "ok": False}

    if not res["tried"]:
        note_once(("notify", title), log,
                  f"抢课成功但未配置通知渠道（config.json 的 feishu / email），"
                  f"结果请到微信「我的报名」核对")
    elif not res["ok"]:
        warn_banner(log, "抢课已成功，但通知没有发出去", [
            f"课程：{title}",
            "飞书与邮件两个通道都失败了（上面有具体原因）。",
            "常见原因：公司/校园网关拦截 SMTP、飞书 webhook 或关键词配置不对。",
            "抢课本身已成功并已入库，请到微信「我的报名」核对。",
            "自检通知通道：python notify.py",
        ])


DEFAULT_JITTER = (1, 3)   # config 未配置 poll_jitter 时的默认抖动范围（秒）


def jitter_range(cfg):
    """解析轮询抖动配置，返回 (lo, hi)；已关闭返回 None。

    config: "poll_jitter": {"enabled": true, "min": 1, "max": 3}
    未配置时默认开启 1~3 秒（兼容旧 config）。
    """
    j = cfg.get("poll_jitter")
    if not isinstance(j, dict):
        return DEFAULT_JITTER
    if not j.get("enabled", True):
        return None
    try:
        lo, hi = int(j.get("min", DEFAULT_JITTER[0])), int(j.get("max", DEFAULT_JITTER[1]))
    except (TypeError, ValueError):
        return DEFAULT_JITTER
    if hi <= 0:
        return None
    if lo > hi:
        lo, hi = hi, lo
    return max(0, lo), max(0, hi)


def random_jitter(cfg):
    """本次轮询额外睡的随机秒数（关闭抖动时为 0）。"""
    r = jitter_range(cfg)
    return 0 if r is None else random.randint(r[0], r[1])


def jitter_text(cfg):
    """用于启动日志的描述文字。"""
    r = jitter_range(cfg)
    return f"+随机{r[0]}~{r[1]}s" if r else "无抖动"


def spin_sleep(seconds, status=""):
    """睡眠 seconds 秒，期间在面板第一行末尾显示转圈动画，表示程序仍在运行。"""
    frames = _SPINNER if _FUN["enabled"] else "|/-\\"
    end = time.time() + seconds
    i = 0
    while time.time() < end:
        dash_status(f"{status} {frames[i % len(frames)]}" if status else frames[i % len(frames)])
        time.sleep(0.2)
        i += 1


def warn_banner(log, title, lines):
    """打印醒目的多行警告横幅。"""
    with dash_suspended:
        log.warning("!" * 60)
        log.warning("!! %s", _tag("warn", title))
        for ln in lines:
            log.warning("!! %s", ln)
        log.warning("!" * 60)


def is_weekday_match(wd, rule):
    if rule == "all":
        return True
    return wd in rule


def parse_server_time(s):
    return GdjtClient._parse_server_time(s)


PAGE_SIZE = 50
MAX_PAGES = 20
MAX_PROBES_PER_ROUND = 50   # 每轮最多新增多少次资格探测，避免首轮 POST 风暴

# SetCredentials 明确失败时，这些提示属于临时性错误，不作为「无资格」缓存
PROBE_TRANSIENT = ("频繁", "超时", "稍后", "系统", "未到", "未开始", "未开放",
                   "不在报名时间", "报名时间未", "还没", "人脸")
# 失败提示里出现这些词，多半是已满而不是无资格
PROBE_FULL = ("满", "上限", "名额", "人数")
# 已经报过名，仍算有资格（后续抢课线程会把它标记为已抢到）
PROBE_ALREADY = ("已报名", "已存在")


def iter_lecture_rows(client, status):
    """逐页拉取某状态的讲座行。"""
    page = 1
    while page <= MAX_PAGES:
        d = client.get_lecture_list(page=page, page_size=PAGE_SIZE, status=status)
        rows = (d.get("data") or {}).get("row", [])
        for r in rows:
            yield r
        if len(rows) < PAGE_SIZE:
            break
        page += 1


def check_eligibility(client, uid, cache, budget):
    """用 SetCredentials 探测报名资格，返回 (verdict, fresh)。

    verdict:
      ok       有凭证码（或已报名），有资格
      no       接口明确拒绝，无报名资格
      no_code  成功但没有凭证码，多半是已满，按不可报处理
      unknown  探测失败/临时错误/本轮额度用完，暂不判定
    """
    now = time.time()
    hit = cache.get(uid)
    if hit:
        verdict, ts = hit
        if verdict == "ok":
            return verdict, False
        ttl = 1800 if verdict == "no" else NO_CODE_TTL
        if now - ts < ttl:
            return verdict, False

    if budget[0] <= 0:
        return "unknown", False
    budget[0] -= 1

    try:
        sc = client.set_credentials(uid)
    except SessionExpired:
        raise
    except Exception:
        return "unknown", False

    msg = str(sc.get("msg") or "")
    if any(k in msg for k in ("未登录", "登录失效", "登录过期")):
        raise SessionExpired(msg)

    verdict, _code, _msg = classify_credentials(sc)
    if verdict in ("ok", "signed", "queued"):
        cache[uid] = ("ok", now)
        return "ok", True
    if verdict in ("full", "unknown"):
        # 已满按 no_code 处理（短缓存，放名额后会重新探测）；
        # unknown 是临时错误，不写缓存，下一轮再试。
        if verdict == "full":
            cache[uid] = ("no_code", now)
            return "no_code", True
        return "unknown", False
    # closed / ineligible：明确没有报名资格，长缓存，别再反复探测
    cache[uid] = ("no", now)
    return "no", True


def fetch_matching(cfg, client, elig_cache, active):
    """拉取【星期 + 校区 + 级别 + 报名资格】都通过的课程，并统计过滤数量。

    返回 (候选课程列表, {状态码: 课程数}, 条件过滤数, 无资格过滤数)。
    状态码: 1=有余位 2=已报满 3=未开启报名。所有计数均为过滤后的口径。
    """
    rule = cfg.get("target_weekdays", "all")
    campus = cfg.get("target_campus", "")
    level_limit = cfg.get("class_level_limit") or {}
    selected = {}
    seen = set()
    counts = {1: 0, 2: 0, 3: 0}
    filtered_cond = 0
    filtered_elig = 0
    budget = [MAX_PROBES_PER_ROUND]

    # 先处理可抢的 1/3，再处理已报满的 2，保证探测额度优先用在候选课上
    for status in (1, 3, 2):
        for r in iter_lecture_rows(client, status):
            uid = r.get("DataId")
            if not uid or uid in seen:
                continue
            seen.add(uid)

            wd = safe_weekday(r.get("LectureTimeStart", ""))
            if not wd or not is_weekday_match(wd, rule):
                filtered_cond += 1
                continue
            if campus and campus not in (r.get("Venue") or ""):
                filtered_cond += 1
                continue
            if level_limit and (r.get("ClassLevelName") or "") not in level_limit:
                filtered_cond += 1
                continue

            # 正在抢课的课程不再探测，避免重复领码覆盖抢课线程手里的凭证码
            if uid in active:
                verdict = "ok"
            else:
                verdict, _ = check_eligibility(client, uid, elig_cache, budget)
            if verdict == "no":
                filtered_elig += 1
                continue

            counts[status] += 1
            if status in (1, 3):
                selected[uid] = r

    return list(selected.values()), counts, filtered_cond, filtered_elig


def notify_and_grab(cfg, client, lec, log, active):
    uid = lec["DataId"]
    name = lec.get("Cathedra", "")
    wd = safe_weekday(lec.get("LectureTimeStart", ""))
    lv = lec.get("ClassLevelName") or ""
    disp = with_level(name, lv)
    if not wd:
        note_once((uid, "wd"), log, f"{disp} 跳过：上课时间无法解析（{lec.get('LectureTimeStart')!r}）")
        return
    remain = int(lec.get("Capacity") or 0) - int(lec.get("SignupNum") or 0)
    level_limit = cfg.get("class_level_limit") or {}

    if db.is_grabbed(uid):
        return                                   # 已经抢到，无需提示
    if db.is_failed(uid):
        note_once((uid, "failed"), log, f"{disp} 跳过：之前已判定终态失败，不再重试"
                                        f"（原因见当时的日志；确需重试删掉 course_status.db 里这一行）")
        return
    if lec.get("LectureHallStatus") == 2:        # 已报满
        return
    if remain <= 0:
        note_once((uid, "norem"), log,
                  f"{disp} 跳过：列表显示没有剩余名额（Capacity={lec.get('Capacity')}, "
                  f"SignupNum={lec.get('SignupNum')}）")
        return
    # 级别限抢数量：该级别已抢满则跳过（并明确告诉你为什么不动）
    if level_limit and lv in level_limit:
        got = db.count_grabbed_by_level(lv)
        if got >= level_limit[lv]:
            note_once((uid, "limit"), log,
                      f"{disp} 跳过：{lv}已抢到 {got}/{level_limit[lv]} 门，达到 "
                      f"class_level_limit 上限（改 config 可放开）")
            return
    try:
        open_ts = parse_server_time(lec.get("TimeSigningUp", ""))
    except Exception:
        note_once((uid, "ts"), log, f"{disp} 跳过：报名开放时间无法解析（{lec.get('TimeSigningUp')!r}）")
        return
    # 新版前端统一把「上课前 1 小时」作为报名截止
    try:
        start_ts = parse_server_time(lec.get("LectureTimeStart", ""))
    except Exception:
        start_ts = None
    if start_ts and client.server_now() >= start_ts - SIGNUP_DEADLINE_LEAD_SECONDS:
        note_once((uid, "deadline"), log,
                  f"{disp} 跳过：报名已截止（上课前 1 小时截止）")
        return
    lead = cfg.get("grab_prepare_lead_seconds", 180)
    # 不做冷却：只要这门课还可抢（本轮列表里状态 1/3 且有余量），每轮扫描都会重新起线程尝试。
    # 正在抢课（线程还活着）时不重复起线程——那个线程本身就在按很短间隔反复提交。
    if client.server_now() >= open_ts - lead and uid not in active:
        active[uid] = True
        note_grab_start(uid, log,
                        f"抢课进度 开始抢课：{disp}（剩余 {remain} 个名额，每 "
                        f"{cfg.get('grab_retry_interval', 0.5)}s 提交一次）")
        dash_grab(uid, _tag("grab", f"{disp} 启动抢课 · 剩余 {remain} 个名额"))
        t = threading.Thread(target=grab_worker,
                             args=(cfg, uid, log, active), daemon=True)
        t.start()


def grab_worker(cfg, uid, log, active):
    """单门课程完整抢课流程（独立 client + 服务器时钟精确等待）。"""
    client = make_client(cfg)
    try:
        det = client.get_lecture_detail(uid)
        if det.get("state") != "success":
            log.error("[%s] 获取详情失败: %s", uid, det.get("msg", det))
            return
        data = det["data"]
        raw_title = data.get("Cathedra", uid)
        wd = safe_weekday(data.get("LectureTimeStart", ""))
        lv = data.get("ClassLevelName") or ""
        title = with_level(raw_title, lv)   # 带级别前缀，用于日志/邮件显示
        if data.get("XSSigningUp"):
            log.info("%s 已报名过", title)
            db.mark_grabbed(uid, raw_title, wd, lv)
            return
        if data.get("LectureHallStatus") == 2:
            note_full(uid, title, "已报满（列表数据有延迟）", log)
            return

        # 精确等到报名开放时间（服务器时钟）
        open_ts = parse_server_time(data.get("TimeSigningUp") or "")
        # 报名截止：上课前 1 小时（与新版前端一致），过了就别再白费力气
        try:
            start_ts = parse_server_time(data.get("LectureTimeStart") or "")
        except Exception:
            start_ts = None
        if start_ts and client.server_now() >= start_ts - SIGNUP_DEADLINE_LEAD_SECONDS:
            note_once((uid, "deadline"), log, f"{title} 跳过：报名已截止（上课前 1 小时截止）")
            return

        class_time = format_class_time(data.get("LectureTimeStart"), data.get("LectureTimeEnd"))

        def finish_success(sign_up_time=""):
            """报名成功后的收尾：落库、横幅、发通知（飞书优先，邮件兜底）。"""
            db.mark_grabbed(uid, raw_title, wd, lv)
            success_banner(log, title, weekday_cn(wd), class_time, sign_up_time, data.get("Venue"))
            log_limit_progress(cfg, log)
            notify_success(cfg, log, title, f"{class_time}（{weekday_cn(wd)}）",
                           sign_up_time, data.get("Venue"))

        def poll_signup_result(timeout=SIGNUP_CONFIRM_SECONDS):
            """提交后等结果：返回 (state, signUpTime)。state 1=成功 -1=未报名 None=超时。

            新版平台是「先排队、后出结果」：前端前 9 次每 3 秒查一次
            GetSginInTime，之后每 5 秒，最多等 100 秒。照抄这个节奏。
            """
            poll_deadline = time.time() + timeout
            n = 0
            last = None
            while time.time() < poll_deadline:
                d = client.get_signin_time(uid).get("data") or {}
                last = d.get("state")
                if last == 1:
                    return 1, d.get("signUpTime", "")
                if last == -1 and n >= 1:
                    return -1, ""
                n += 1
                time.sleep(3.0 if n < 9 else 5.0)
            return last, ""

        def refresh_code(prefix):
            """重新领凭证码。返回 (code, stop)：stop=True 表示这轮不用再抢了。"""
            sc2 = client.set_credentials(uid)
            if sc2.get("state") != "success":
                log.info("%s %s失败: %s", title, prefix, sc2.get("msg", sc2))
                return None, True
            verdict2, code2, msg2 = classify_credentials(sc2)
            if verdict2 == "ok":
                return code2, False
            if verdict2 == "signed":
                log.info("%s 已报名过（服务端状态：%s）", title, msg2 or "已报名")
                db.mark_grabbed(uid, raw_title, wd, lv)
                return None, True
            if verdict2 in ("closed", "ineligible"):
                note_once((uid, "noelig"), log,
                          f"{title} 跳过：{msg2 or '无报名资格'}（本轮扫描不再尝试）")
                return None, True
            note_full(uid, title, f"{prefix}失败（{msg2 or '已满'}）", log)
            return None, True

        # 领凭证码：新版 state 恒为 success，真实结论在 data.status（见 classify_credentials）
        sc = client.set_credentials(uid)
        if sc.get("state") != "success":
            log.error("%s SetCredentials 失败: %s", title, sc.get("msg", sc))
            return
        verdict, code, cred_msg = classify_credentials(sc)
        if verdict == "signed":
            log.info("%s 已报名过（服务端状态：%s）", title, cred_msg or "已报名")
            db.mark_grabbed(uid, raw_title, wd, lv)
            return
        if verdict == "queued":
            # 之前提交的请求还在排队：先查结果，别重复提交
            dash_grab(uid, f"{_tag('wait', f'{title} 排队中，等待报名结果')}  {spin()}")
            state, t = poll_signup_result()
            if state == 1:
                finish_success(t)
                return
            log.info("%s 排队结果未确认（state=%s），重新领码继续", title, state)
            sc = client.set_credentials(uid)
            verdict, code, cred_msg = classify_credentials(sc)
        if verdict in ("closed", "ineligible"):
            note_once((uid, "noelig"), log,
                      f"{title} 跳过：{cred_msg or '无报名资格'}（本轮扫描不再尝试）")
            return
        if verdict != "ok" or not code:
            note_full(uid, title, f"未取得凭证码（{cred_msg or '已满'}）", log)
            return
        _noted.pop((uid, "full"), None)   # 拿到凭证码，说明有余位，清掉「已满」提示记录

        # 等到「开放前 CODE_REFRESH_LEAD_SECONDS 秒」，再刷新一次凭证码。
        # 凭证码会过期（实测一分钟到几分钟），太早领的码到点可能已经失效。
        dash_grab(uid, f"{_tag('wait', f'{title} 已领到凭证码')}  {spin()}")
        refresh_at = open_ts - CODE_REFRESH_LEAD_SECONDS
        wait_start = client.server_now()
        wait_total = max(1.0, open_ts - wait_start)   # 进度条分母：从此刻到开放
        while True:
            now = client.server_now()
            if now >= refresh_at:
                break
            remain = refresh_at - now
            dash_grab(uid, wait_line(title, open_ts - now, wait_total))
            if remain > 3:
                time.sleep(min(1.0, remain - 2.5))
            else:
                time.sleep(0.05)

        try:
            fresh, stop = refresh_code("临近开放刷新凭证码")
            if stop:
                return
            if fresh:
                code = fresh
                dash_grab(uid, f"{_tag('wait', f'{title} 凭证码已刷新')}  {spin()}")
        except SessionExpired:
            raise
        except Exception as e:
            log.info("%s 临近开放刷新凭证码异常（%s），继续用旧码", title, e)

        # 精确等到开放时间
        while True:
            remain = open_ts - client.server_now()
            if remain <= 0:
                break
            dash_grab(uid, wait_line(title, remain, wait_total))
            if remain > 3:
                time.sleep(min(1.0, remain - 2.5))
            else:
                time.sleep(0.05)
        log.info("%s 到点，提交报名", title)

        # 抢课循环：每隔 grab_retry_interval 秒发一次报名请求，直到抢到 / 没余位 / 终态失败
        interval = float(cfg.get("grab_retry_interval", 0.5))
        deadline = time.time() + GRAB_MAX_SECONDS
        attempts = 0
        submitted = False
        refreshes = 0
        errors = 0
        next_note = time.time() + 60
        next_err_note = time.time() + 15

        def panel(note="", n=None):
            """只更新面板里这门课的那一行，不新增日志行。"""
            k = attempts if n is None else n
            if _FUN["enabled"]:
                msg = f"{_tag('grab', title)} 第 {k} 次冲锋"
                if note:
                    msg += f" · {_fit(note, 28)}"
                msg += f"  {spin()}"
            else:
                msg = f"{title} 已提交 {k} 次"
                if note:
                    msg += f" · {_fit(note, 36)}"
            dash_grab(uid, msg)

        while time.time() < deadline:
            attempts += 1
            last_msg = ""
            try:
                r = client.signup(code, uid)
            except SessionExpired:
                raise
            except Exception as e:
                # 提交接口偶发超时/断连：不要静默重试，否则终端一片安静、看不出发生了什么
                errors += 1
                panel(f"请求异常: {e}")          # 终端只看面板这一行动态刷新即可
                if errors == 1 or time.time() >= next_err_note:
                    log.info("抢课进度 %s 提交请求异常（第 %d 次）: %s；已退避重试",
                             title, errors, e)
                    next_err_note = time.time() + 60
                time.sleep(min(interval * (2 ** min(errors, 4)), 5.0))
                continue
            if r.get("state") == "success":
                submitted = True
                break
            last_msg = str(r.get("msg", r))
            if any(k in last_msg for k in ("未登录", "登录失效", "登录过期")):
                raise SessionExpired(last_msg)
            if any(k in last_msg for k in RATE_LIMIT_KEYWORDS):
                # 被限流：只放缓，不算失败、更不能标记终态（否则一次限流就永久放弃这门课）
                panel("被限流，放慢后继续")
                log.info("%s 被限流（%s），放慢后继续", title, last_msg)
                time.sleep(max(interval, 2.0))
                continue
            if any(k in last_msg for k in FULL_KEYWORDS):
                # 提交时才发现已满：不标记失败、不冷却，当作「没有余位」的课程继续监控。
                # 等有人退课释放名额，后续轮次还能再抢。
                log.info("%s 提交时已满（第 %d 次），等余位后继续", title, attempts)
                return
            if any(k in last_msg for k in TERMINAL_KEYWORDS):
                # 平台对「已报名」的重复提交也会回「已报名」类文案：
                # 先查一下服务端，确实报上了就别当成失败拉黑。
                sdata = (client.get_signin_time(uid).get("data") or {})
                if sdata.get("state") == 1:
                    finish_success(sdata.get("signUpTime", ""))
                    return
                log.info("%s 报名失败(终态): %s", title, last_msg)
                db.mark_failed(uid, raw_title, wd, lv)
                return
            if any(k in last_msg for k in CODE_INVALID_KEYWORDS):
                # 「报名失败！请重新进入详情页」= 凭证码失效（只能用一次/已过期）。
                # 先查一下服务端到底有没有记上这次报名，再重新领一张码继续提交。
                sdata = (client.get_signin_time(uid).get("data") or {})
                if sdata.get("state") == 1:
                    finish_success(sdata.get("signUpTime", ""))
                    return
                if sdata.get("state") == -1:
                    # 新版 GetSginInTime 的 -1 只是「当前无法报名/已满」，不代表永久失败，
                    # 不能拉黑：等有人退课释放名额后还要继续抢。
                    log.info("%s 服务端返回未报名（可能已满），本轮未抢到，继续监控", title)
                    return
                if refreshes >= MAX_CODE_REFRESHES:
                    log.warning("抢课进度 %s 连续重新领码 %d 次仍被拒（%s）：不是凭证问题，是服务端真实拒绝"
                                "（多半是名额缓存未刷新/批次未放号/资格限制），本轮放弃，下一轮再试",
                                title, refreshes, last_msg)
                    return
                refreshed, stop = refresh_code("重新领码")
                if stop or not refreshed:
                    return
                code = refreshed
                refreshes += 1
                panel(f"凭证码失效，已换新码（第 {refreshes} 次）")
                # 终端只在面板那行刷新；日志文件留一条记录即可
                log.info("抢课进度 %s 凭证码已失效，已重新领取（第 %d 次）", title, refreshes)
                time.sleep(max(interval, 0.3))
                continue
            panel(last_msg)                       # 终端面板原地刷新次数和最近返回
            if time.time() >= next_note:          # 进度只写日志文件（控制台已被上面那行取代）
                log.info("抢课进度 %s 已提交 %d 次，最近返回: %s", title, attempts, last_msg)
                next_note = time.time() + 60
            time.sleep(interval)
        if not submitted:
            log.warning("抢课进度 %s 连续提交 %d 次仍未成功（其中请求异常 %d 次），交给下一轮扫描继续",
                        title, attempts, errors)
            return

        state, sign_up_time = poll_signup_result()
        if state == 1:
            finish_success(sign_up_time)
            return
        if state == -1:
            # -1 只表示「当前未报名/已满」，不是永久失败，下一轮扫描还会继续抢
            log.info("%s 服务端返回未报名（可能已满/被拒），本轮未抢到，继续监控", title)
            return
        log.warning("%s 确认超时（已等待 %d 秒），如已报名请到「我的报名」核对；下一轮会再查",
                    title, SIGNUP_CONFIRM_SECONDS)
    except SessionExpired as e:
        log.error("会话失效，需重新抓 Cookie 更新 config.json: %s", e)
    except Exception as e:
        log.error("[%s] 抢课异常: %s", uid, e)
    finally:
        active.pop(uid, None)
        dash_grab_done(uid)


def main():
    splash()                            # 启动开场图（每次启动都输出）
    relax_console_encoding()
    cfg = load_config()
    init_fun(cfg)                       # 终端趣味化开关（config.terminal_fun）
    log = setup_logging(cfg.get("log_path", "./monitor.log"))
    db.init_db()
    os.environ["GDJT_CLIENT_AUTH"] = cfg.get("authorization", "")

    # Cookie 是否存在
    sid = (cfg.get("session") or {}).get("pg_asp_session_id", "")
    if not sid.strip():
        warn_banner(log, "缺少登录 Cookie！", [
            "config.json 里的 session.pg_asp_session_id 为空。",
            "请按 README「第 1 步」抓取 Cookie 并填写，或先运行: python selftest.py",
        ])
        sys.exit(2)

    client = make_client(cfg)
    retry_gap = float(cfg.get("startup_retry_interval") or STARTUP_RETRY_SECONDS)
    attempt = 0
    while True:
        attempt += 1
        try:
            d = client.get_lecture_list(page=1, page_size=1, status=0)
            if d.get("state") != "success":
                warn_banner(log, "登录 Cookie 无效或已过期！", [
                    f"接口返回: {d.get('msg', d)}",
                    "请按 README「第 1 步」重新抓取 Cookie 更新 config.json 后重启。",
                    "可先运行: python selftest.py 自检链路。",
                ])
                sys.exit(2)
            if not client.is_finish_face():
                warn_banner(log, "未完成人脸采集！", [
                    "报名前需在微信里完成人脸采集，否则无法报名。",
                ])
                sys.exit(3)
            log.info("✓ 会话有效，服务器时钟偏差 %.3fs", client.server_offset)
            break
        except SessionExpired as e:
            warn_banner(log, "登录 Cookie 无效或已过期！", [
                f"异常: {e}",
                "请按 README「第 1 步」重新抓取 Cookie 更新 config.json 后重启。",
                "可先运行: python selftest.py 自检链路。",
            ])
            sys.exit(2)
        except Exception as e:
            # 服务端 5xx / 网络抖动：平台侧故障，重试就可能恢复，不退出。
            # 只有 Cookie 失效（SessionExpired / 接口明确返回失败）才停止。
            if attempt == 1:
                warn_banner(log, "启动检查失败（服务端 5xx / 网络异常），将自动重试", [
                    f"异常: {e}",
                    f"每隔 {retry_gap:.0f} 秒重试一次，成功后自动继续监控；Ctrl+C 可退出。",
                    "Cookie 过期会返回 HTTP 401 并直接提示重抓，不会走这里；",
                    "持续 5xx 一般是平台故障/维护，耐心等待即可。",
                ])
            elif looks_like_stale_session(e) and (attempt in (3, 10) or attempt % 30 == 0):
                warn_banner(log, "服务端连续返回 HTTP 5xx：多半是平台故障/维护", [
                    "新版平台对过期/未登录会话改回 HTTP 401，Cookie 过期会被单独识别。",
                    "因此持续 5xx 不是 Cookie 问题，重试即可；如持续很久可稍后再运行。",
                    "若想确认登录态，可运行: python selftest.py",
                ])
            else:
                log.warning("启动检查仍失败（第 %d 次）：%s；%.0f 秒后再试",
                            attempt, e, retry_gap)
            time.sleep(retry_gap)

    log.info("开始监控: target_weekdays=%s, target_campus=%s, class_level_limit=%s, 扫描间隔=%ss(%s), 抢课提交间隔=%ss",
             cfg.get("target_weekdays"), cfg.get("target_campus", ""),
             cfg.get("class_level_limit"), cfg.get("poll_interval", 5), jitter_text(cfg),
             float(cfg.get("grab_retry_interval", 0.5)))
    log_limit_progress(cfg, log)
    active = {}
    elig_cache = {}
    poll = cfg.get("poll_interval", 5)
    status = ""
    panel_status = ""
    fails = 0
    while True:
        try:
            lectures, counts, filtered_cond, filtered_elig = fetch_matching(
                cfg, client, elig_cache, active)
            fails = 0
            status = (f"本轮扫描: 有余位={counts.get(1, 0)} 未开启={counts.get(3, 0)} "
                      f"已报满={counts.get(2, 0)} 可抢={len(lectures)} "
                      f"抢课中={len(active)} "
                      f"已过滤={filtered_cond + filtered_elig}"
                      f"(条件{filtered_cond}/无资格{filtered_elig})")
            log.info("%s", status)   # 写日志文件（控制台被过滤掉）
            panel_status = scan_panel(status) or status
            dash_status(panel_status)   # 控制台面板第一行，原地刷新
            # 只要本轮列表里还有可抢的课，就都为它们发一次抢课请求（无冷却）。
            # 抢课线程内部按 grab_retry_interval（默认 0.5s）连续提交，直到没余位。
            for lec in lectures:
                notify_and_grab(cfg, client, lec, log, active)
        except SessionExpired as e:
            log.error("会话失效: %s", e)
            log.error("请重新抓 Cookie 更新 config.json 后重启程序")
            sys.exit(2)
        except Exception as e:
            # 网络抖动（超时/SSL 握手超时）已由客户端自动重试 2 次，走到这里说明仍失败
            fails += 1
            log.error("本轮异常(继续下一轮): %s （连续失败 %d 轮）", e, fails)
            if fails in (5, 20) and looks_like_stale_session(e):
                warn_banner(log, "服务端连续返回 HTTP 5xx：多半是平台故障/维护", [
                    "新版平台对过期/未登录会话改回 HTTP 401，Cookie 过期会被单独识别（程序会直接退出提示）。",
                    "持续 5xx 不是 Cookie 问题，程序会继续下一轮扫描；",
                    "如持续很久，可稍后重启，或运行 selftest.py 确认登录态。",
                ])
            elif fails in (5, 20):
                warn_banner(log, "连续多轮请求失败，请检查网络", [
                    f"已连续失败 {fails} 轮，最近一次: {e}",
                    "1) 检查本机网络 / 校园网是否正常；",
                    "2) 若开着 Clash/梯子，请关闭「全局/TUN」或退出代理软件",
                    "   （本程序默认直连，不读 HTTP(S)_PROXY 环境变量）；",
                    "3) 若必须走代理，启动前设置 GDJT_USE_ENV_PROXY=1。",
                ])
        # 扫描间隔保持不变（poll_interval + 可选抖动）；
        # 「每 grab_retry_interval 秒发一次抢课请求」由抢课线程负责，与扫描频率无关。
        spin_sleep(poll + random_jitter(cfg), panel_status or status)
