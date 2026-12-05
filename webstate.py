"""Web 控制台的进程内状态桥。

监控进程（webui_monitor.py）在运行时把状态写进 webui_state.json，
webui.py 读取该文件并用 SSE 之外的最简单方式（轮询）推给前端。
纯标准库，不影响命令行模式：只有设置了 GDJT_WEB_STATE=1 才会写文件。
"""
from __future__ import annotations

import atexit
import json
import os
import re
import threading
import time
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent
STATE_PATH = Path(os.environ.get("GDJT_WEB_STATE_PATH") or (PROJECT_ROOT / "webui_state.json"))

_LOCK = threading.RLock()
_DIRTY = False
_STARTED = False
_WRITER = None

MAX_ACTIVE = 24
MAX_EVENTS = 80
MAX_SUCCESSES = 40
MAX_FAILURES = 40
MAX_SKIPS = 40

_ATTEMPT_RE = re.compile(r"第\s*(\d+)\s*次|已提交\s*(\d+)\s*次")
_ICON_RE = re.compile(r"[⠀-⣿️☀-➿]")
_SPIN_RE = re.compile(r"[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]")


def enabled() -> bool:
    return os.environ.get("GDJT_WEB_STATE", "").strip() in ("1", "true", "yes")


def _now() -> float:
    return round(time.time(), 3)


def _new_state(pid=None) -> dict:
    return {
        "v": 1,
        "pid": pid or os.getpid(),
        "started_at": _now(),
        "updated_at": _now(),
        "phase": "starting",           # starting | monitoring | stopped | error
        "stop_reason": "",
        "exit_code": None,
        "session": {"valid": None, "face": None, "offset": 0.0, "checked_at": None},
        "last_scan": None,
        "active": {},
        "successes": [],
        "failures": [],
        "skips": [],
        "events": [],
        "notify": {"last": None},
        "stats": {"scans": 0},
    }


_STATE = _new_state()


def _mark_dirty() -> None:
    global _DIRTY
    _DIRTY = True
    _ensure_writer()


def _ensure_writer() -> None:
    global _STARTED
    if _STARTED:
        return
    _STARTED = True
    t = threading.Thread(target=_writer_loop, name="webstate-writer", daemon=True)
    t.start()
    atexit.register(flush)


def _writer_loop() -> None:
    while True:
        time.sleep(0.35)
        try:
            if _DIRTY:
                flush()
        except Exception:
            pass


def flush() -> None:
    global _DIRTY
    if not enabled():
        return
    with _LOCK:
        if not _DIRTY:
            return
        _STATE["updated_at"] = _now()
        snapshot = json.dumps(_STATE, ensure_ascii=False, separators=(",", ":"))
        _DIRTY = False
    try:
        tmp = STATE_PATH.with_suffix(STATE_PATH.suffix + f".{os.getpid()}.tmp")
        tmp.write_text(snapshot, encoding="utf-8")
        os.replace(tmp, STATE_PATH)
    except Exception:
        with _LOCK:
            _DIRTY = True


def read(path=None) -> dict | None:
    p = Path(path) if path else STATE_PATH
    try:
        with _LOCK:
            data = json.loads(p.read_text(encoding="utf-8"))
        if isinstance(data, dict) and data.get("v") == 1:
            return data
    except Exception:
        pass
    return None


# ---------- 写入接口（供 webui_monitor.py 调用） ----------

def boot(pid=None) -> None:
    global _STATE
    if not enabled():
        return
    with _LOCK:
        _STATE = _new_state(pid)
        _STATE["phase"] = "starting"
    _mark_dirty()


def set_phase(phase: str, reason: str = "", exit_code=None) -> None:
    if not enabled():
        return
    with _LOCK:
        _STATE["phase"] = phase
        if reason:
            _STATE["stop_reason"] = reason
        if exit_code is not None:
            _STATE["exit_code"] = exit_code
    _mark_dirty()


def set_session(valid=None, offset=None, face=None, server_time=None) -> None:
    if not enabled():
        return
    with _LOCK:
        s = _STATE["session"]
        if valid is not None:
            s["valid"] = bool(valid)
        if offset is not None:
            s["offset"] = round(float(offset), 3)
        if face is not None:
            s["face"] = bool(face)
        if server_time:
            s["server_time"] = server_time
        s["checked_at"] = _now()
        if valid:
            _STATE["phase"] = "monitoring"
    _mark_dirty()


def set_scan(counts: dict, candidates: int, active_count: int,
             filtered_cond: int = 0, filtered_elig: int = 0) -> None:
    if not enabled():
        return
    clean = {}
    for k, v in (counts or {}).items():
        try:
            clean[str(int(k))] = int(v)
        except Exception:
            continue
    with _LOCK:
        _STATE["last_scan"] = {
            "at": _now(),
            "counts": clean,
            "candidates": int(candidates),
            "active": int(active_count),
            "filtered_cond": int(filtered_cond),
            "filtered_elig": int(filtered_elig),
        }
        _STATE["stats"]["scans"] = int(_STATE["stats"].get("scans") or 0) + 1
        _STATE["phase"] = "monitoring"
    _mark_dirty()


def grab_start(uid: str, title: str, level: str = "", remaining=None,
               open_ts=None, class_time: str = "", venue: str = "") -> None:
    if not enabled() or not uid:
        return
    with _LOCK:
        if len(_STATE["active"]) >= MAX_ACTIVE:
            # 极端情况下丢掉最早的一条，避免文件无限增长
            oldest = min(_STATE["active"].items(), key=lambda kv: kv[1].get("started_at", 0))[0]
            _STATE["active"].pop(oldest, None)
        _STATE["active"][uid] = {
            "uid": uid,
            "title": title or uid,
            "level": level or "",
            "remaining": remaining,
            "open_ts": open_ts,
            "class_time": class_time or "",
            "venue": venue or "",
            "started_at": _now(),
            "updated_at": _now(),
            "phase": "waiting",
            "attempts": 0,
            "note": "已启动抢课",
            "last_result": "",
        }
    _mark_dirty()


def grab_text(uid: str, text: str) -> None:
    """抓取终端面板里该课的一行文字，提炼成可读状态。"""
    if not enabled() or not uid:
        return
    raw = _SPIN_RE.sub("", _ICON_RE.sub("", str(text or ""))).strip()
    with _LOCK:
        entry = _STATE["active"].get(uid)
        if not entry:
            return
        m = _ATTEMPT_RE.search(raw)
        if m:
            entry["attempts"] = max(entry["attempts"], int(m.group(1) or m.group(2) or 0))
        entry["note"] = raw[:220]
        entry["updated_at"] = _now()
        if "冲锋" in raw or "提交" in raw or "已提交" in raw:
            entry["phase"] = "grabbing"
        elif "排队" in raw or "等待报名结果" in raw or "确认" in raw:
            entry["phase"] = "confirming"
        elif "凭证码失效" in raw:
            entry["phase"] = "grabbing"
        elif "领到凭证码" in raw or "刷新凭证码" in raw or "等待开放" in raw or "启动抢课" in raw:
            entry["phase"] = "waiting"
        entry["last_result"] = raw[-120:]
    _mark_dirty()


def grab_phase(uid: str, phase: str, note: str = "") -> None:
    if not enabled() or not uid:
        return
    with _LOCK:
        entry = _STATE["active"].get(uid)
        if not entry:
            return
        entry["phase"] = phase
        if note:
            entry["note"] = note[:220]
        entry["updated_at"] = _now()
    _mark_dirty()


def grab_done(uid: str) -> None:
    if not enabled() or not uid:
        return
    with _LOCK:
        _STATE["active"].pop(uid, None)
    _mark_dirty()


def _title_key(title: str) -> str:
    return re.sub(r"^\[[^\]]*\]\s*", "", (title or "").strip())


def success(uid: str = "", name: str = "", level: str = "", class_time: str = "",
            sign_up_time: str = "", venue: str = "", source: str = "") -> None:
    if not enabled():
        return
    now = _now()
    with _LOCK:
        key = uid or _title_key(name)
        found = None
        for item in _STATE["successes"]:
            if (uid and item.get("uid") == uid) or _title_key(item.get("title")) == _title_key(name):
                found = item
                break
        if found:
            found.update({k: v for k, v in {
                "uid": uid or found.get("uid"),
                "title": name or found.get("title"),
                "level": level or found.get("level"),
                "class_time": class_time or found.get("class_time"),
                "sign_up_time": sign_up_time or found.get("sign_up_time"),
                "venue": venue or found.get("venue"),
                "at": now,
            }.items() if v not in (None, "")})
            found["source"] = source or found.get("source") or "grab"
        else:
            _STATE["successes"].insert(0, {
                "uid": key,
                "title": name or uid,
                "level": level or "",
                "class_time": class_time,
                "sign_up_time": sign_up_time,
                "venue": venue,
                "at": now,
                "source": source or "grab",
            })
            del _STATE["successes"][MAX_SUCCESSES:]
        if uid:
            _STATE["active"].pop(uid, None)
        else:
            # success_banner 只给得到带级别前缀的标题，按标题回查正在抢的那门课
            target_key = _title_key(name)
            for a_uid, entry in list(_STATE["active"].items()):
                if _title_key(entry.get("title")) == target_key:
                    _STATE["active"].pop(a_uid, None)
                    break
        event("success", "已报名过" if source == "already" else "抢课成功", name or uid)
    _mark_dirty()


def failure(uid: str = "", name: str = "", level: str = "", reason: str = "") -> None:
    if not enabled():
        return
    now = _now()
    with _LOCK:
        _STATE["failures"].insert(0, {
            "uid": uid,
            "title": name or uid,
            "level": level,
            "reason": reason[:240],
            "at": now,
        })
        del _STATE["failures"][MAX_FAILURES:]
        if uid:
            _STATE["active"].pop(uid, None)
    event("error", "终态失败", f"{name or uid} {reason}".strip())
    _mark_dirty()


def skip(msg: str) -> None:
    if not enabled() or not msg:
        return
    with _LOCK:
        if _STATE["skips"] and _STATE["skips"][0].get("msg") == msg:
            return
        _STATE["skips"].insert(0, {"msg": msg[:260], "at": _now()})
        del _STATE["skips"][MAX_SKIPS:]
    _mark_dirty()


def event(kind: str, title: str, detail: str = "") -> None:
    if not enabled():
        return
    with _LOCK:
        # 同样的短消息 90 秒内只留一条，避免网络抖动刷屏
        if _STATE["events"]:
            last = _STATE["events"][0]
            if last.get("title") == title and last.get("detail") == detail and \
                    _now() - float(last.get("at") or 0) < 90:
                return
        _STATE["events"].insert(0, {
            "kind": kind, "title": title, "detail": detail[:300], "at": _now(),
        })
        del _STATE["events"][MAX_EVENTS:]
    _mark_dirty()


def notify_result(res: dict, subject: str = "") -> None:
    if not enabled():
        return
    with _LOCK:
        _STATE["notify"]["last"] = {
            "at": _now(),
            "subject": subject,
            "tried": bool(res.get("tried")),
            "ok": bool(res.get("ok")),
            "feishu": res.get("feishu"),
            "email": res.get("email"),
        }
    if res.get("ok"):
        event("notify", "通知已发送", subject)
    elif res.get("tried"):
        event("warn", "通知发送失败", subject)
    _mark_dirty()


def stopped(reason: str = "", exit_code=None) -> None:
    if not enabled():
        return
    with _LOCK:
        _STATE["phase"] = "stopped" if not exit_code else "error"
        _STATE["stop_reason"] = reason
        _STATE["exit_code"] = exit_code
        _STATE["active"] = {}
    _mark_dirty()
    flush()
