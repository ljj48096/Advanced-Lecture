"""讲座、后台任务与运行状态汇总。

依赖 webui_core 中的配置、记录和监控进程对象。
"""
from __future__ import annotations

import copy
import os
import re
import subprocess
import sys
import threading
import time
from collections import deque
from datetime import datetime

from webui_core import (
    APP_VERSION, BJT, CONFIG_PATH, LOG_PATH, MANAGER, RECORDS, ROOT, STATE_PATH,
    STORE, ApiError, config_summary, is_placeholder, parse_bj, pid_alive,
)
import webstate

try:
    import monitor  # 复用 classify_credentials
except Exception:  # pragma: no cover
    monitor = None


# ---------------------------------------------------------------- 讲座大厅

class LecturesService:
    def __init__(self):
        self._lock = threading.RLock()
        self._cache = None
        self._cache_at = 0
        self._error = None
        self._error_at = 0
        self._probes = {}
        self._probe_lock = threading.Lock()

    def invalidate(self):
        with self._lock:
            self._cache = None
            self._cache_at = 0

    def client(self):
        cfg = STORE.get()
        session = cfg.get("session") or {}
        if is_placeholder(session.get("pg_asp_session_id")):
            raise ApiError("还没有配置登录 Cookie，请先在「设置」中填写", 400, "no_session")
        from gdjt_client import GdjtClient
        os.environ["GDJT_CLIENT_AUTH"] = cfg.get("authorization", "")
        return GdjtClient(
            session_id=session.get("pg_asp_session_id", ""),
            weixin_code_id=session.get("pg_asp_weixin_code_id", ""),
            token=session.get("token") or cfg.get("token") or "",
        )

    def get(self, force=False) -> dict:
        with self._lock:
            if not force and self._cache and time.time() - self._cache_at < 45:
                return copy.deepcopy(self._cache)
            if not force and self._error and time.time() - self._error_at < 8:
                raise ApiError(self._error["message"], self._error["status"], self._error["code"])
        cfg = STORE.get()
        client = self.client()
        rows, seen = [], set()
        try:
            for page in range(1, 13):
                data = client.get_lecture_list(page=page, page_size=50, status=0)
                if data.get("state") != "success":
                    raise ApiError(f"平台返回失败：{data.get('msg') or data.get('code') or '未知错误'}",
                                   502, "platform_error")
                batch = (data.get("data") or {}).get("row") or []
                for item in batch:
                    uid = str(item.get("DataId") or "")
                    if uid and uid not in seen:
                        seen.add(uid)
                        rows.append(item)
                if len(batch) < 50:
                    break
        except ApiError as exc:
            with self._lock:
                self._error = {"message": exc.message, "status": exc.status, "code": exc.code}
                self._error_at = time.time()
            raise
        except Exception as exc:
            name = type(exc).__name__
            if "SessionExpired" in name:
                msg = "登录 Cookie 已过期或无效，请在手机上重新抓取"
                code = "session_expired"
            elif "HttpError" in name:
                msg = f"平台请求失败：{exc}"
                code = "http_error"
            else:
                msg = f"读取讲座列表失败：{exc}"
                code = "network_error"
            with self._lock:
                self._error = {"message": msg, "status": 502, "code": code}
                self._error_at = time.time()
            raise ApiError(msg, 502, code)

        now = client.server_now()
        records = {r["course_uid"]: r for r in RECORDS.all()}
        with self._lock:
            probes = dict(self._probes)
        limits = cfg.get("class_level_limit") if isinstance(cfg.get("class_level_limit"), dict) else {}
        grabbed_by_level = RECORDS.summary()["by_level"]
        normalized = [self._normalize(r, cfg, limits, records, probes,
                                      grabbed_by_level, now) for r in rows]
        normalized.sort(key=lambda r: (r["signup_ts"] is None, r["signup_ts"] or 0,
                                       r["start_ts"] or 0))
        payload = {
            "ok": True,
            "rows": normalized,
            "fetched_at": time.time(),
            "server_offset": round(client.server_offset, 3),
            "server_time": client.last_server_time,
            "total": len(normalized),
        }
        with self._lock:
            self._cache = payload
            self._cache_at = time.time()
            self._error = None
        return copy.deepcopy(payload)

    @staticmethod
    def _normalize(row: dict, cfg: dict, limits: dict, records: dict, probes: dict,
                   grabbed_by_level: dict, now: float) -> dict:
        def as_int(v, default=0):
            try:
                return int(float(v))
            except Exception:
                return default

        uid = str(row.get("DataId") or "")
        title = str(row.get("Cathedra") or "").strip() or "未命名讲座"
        venue = str(row.get("Venue") or "").strip()
        level = str(row.get("ClassLevelName") or "").strip()
        start_raw = str(row.get("LectureTimeStart") or "")
        end_raw = str(row.get("LectureTimeEnd") or "")
        signup_raw = str(row.get("TimeSigningUp") or "")
        start_ts = parse_bj(start_raw)
        signup_ts = parse_bj(signup_raw)
        capacity = as_int(row.get("Capacity"))
        signup_num = as_int(row.get("SignupNum"))
        status = as_int(row.get("LectureHallStatus"))
        remaining = max(0, capacity - signup_num)
        weekday = int(datetime.fromtimestamp(start_ts, BJT).isoweekday()) if start_ts else 0

        rule = cfg.get("target_weekdays", "all")
        campus = str(cfg.get("target_campus") or "").strip()
        level_ok = (not limits) or (level in limits)
        weekday_ok = rule == "all" or weekday in (rule or [])
        campus_ok = not campus or campus in venue

        blockers = []
        if not weekday_ok:
            blockers.append({"code": "weekday", "text": f"上课日不在监控星期内"})
        if not campus_ok:
            blockers.append({"code": "campus", "text": f"地点不含「{campus}」"})
        if not level_ok:
            blockers.append({"code": "level", "text": f"级别「{level or '未知'}」未开启限抢"})
        if status == 2:
            blockers.append({"code": "full", "text": "当前已报满，等有人退课才可能释放名额"})
        elif status == 4:
            blockers.append({"code": "ended", "text": "讲座已结束"})
        elif status == 0:
            blockers.append({"code": "unknown_status", "text": "平台未返回可报名状态"})
        if status in (1, 3) and remaining <= 0:
            blockers.append({"code": "no_slots", "text": "列表显示剩余名额为 0"})
        if start_ts and now >= start_ts - 3600:
            blockers.append({"code": "deadline", "text": "报名已截止（上课前 1 小时）"})
        rec = records.get(uid)
        if rec and rec.get("grabbed") == 1:
            blockers.append({"code": "grabbed", "text": "你已经抢到这门课"})
        elif rec and rec.get("grabbed") == -1:
            blockers.append({"code": "failed", "text": "曾被判定终态失败，监控不会重试"})
        if limits and level in limits:
            got = int((grabbed_by_level.get(level) or {}).get("grabbed", 0))
            if got >= int(limits.get(level, 0)):
                blockers.append({"code": "limit", "text": f"{level}已达限抢上限 {got}/{limits[level]}"})
        probe = probes.get(uid)
        if probe:
            verdict = probe.get("verdict")
            if verdict in ("no", "closed", "ineligible"):
                blockers.append({"code": "ineligible",
                                 "text": probe.get("message") or "无报名资格"})

        return {
            "uid": uid,
            "title": title,
            "venue": venue,
            "level": level,
            "status": status,
            "capacity": capacity,
            "signup_num": signup_num,
            "remaining": remaining,
            "weekday": weekday,
            "start_raw": start_raw,
            "end_raw": end_raw,
            "signup_raw": signup_raw,
            "start_ts": start_ts,
            "signup_ts": signup_ts,
            "start_text": _format_class_time(start_raw, end_raw),
            "signup_text": signup_raw.replace("T", " ")[:16],
            "match": {"weekday": weekday_ok, "campus": campus_ok, "level": level_ok,
                      "target": weekday_ok and campus_ok and level_ok},
            "blockers": blockers,
            "probe": probe,
            "grabbed": bool(rec and rec.get("grabbed") == 1),
            "failed": bool(rec and rec.get("grabbed") == -1),
        }

    def probe(self, uid: str) -> dict:
        uid = str(uid or "").strip()
        if not uid:
            raise ApiError("缺少讲座 ID", 400)
        st = webstate.read(STATE_PATH) or {}
        if uid in (st.get("active") or {}):
            return {"verdict": "active", "message": "正在抢课中，无需探测", "active": True}
        now = time.time()
        cached = self._probes.get(uid)
        if cached and now - cached.get("at", 0) < cached.get("ttl", 300):
            return copy.deepcopy(cached)
        with self._probe_lock:
            cached = self._probes.get(uid)
            if cached and time.time() - cached.get("at", 0) < cached.get("ttl", 300):
                return copy.deepcopy(cached)
            client = self.client()
            try:
                sc = client.set_credentials(uid)
            except Exception as exc:
                if "SessionExpired" in type(exc).__name__:
                    raise ApiError("登录 Cookie 已过期，请重新抓取", 401, "session_expired")
                raise ApiError(f"探测资格失败：{exc}", 502, "probe_error")
            verdict, code, msg = (monitor.classify_credentials(sc) if monitor
                                  else ("unknown", "", str(sc.get("msg") or "")))
            data = sc.get("data") or {}
            status = data.get("status")
            text = {
                "ok": "有报名资格，可以抢课",
                "signed": "你已经报过这门课",
                "full": "已报满或名额释放中",
                "queued": "排队中，之前的报名请求仍在处理",
                "closed": "报名已截止",
                "ineligible": msg or "无报名资格",
                "unknown": msg or "暂时无法判断（服务端临时错误）",
            }.get(verdict, msg or verdict)
            ttl = 1800 if verdict in ("ok", "signed", "no", "ineligible", "closed") else 300
            result = {
                "verdict": verdict,
                "message": text,
                "status": status,
                "has_code": bool(code),
                "at": time.time(),
                "ttl": ttl,
                "raw_message": str(data.get("message") or sc.get("msg") or ""),
            }
            self._probes[uid] = result
            return copy.deepcopy(result)


def _format_class_time(start_raw: str, end_raw: str) -> str:
    s = parse_bj(start_raw)
    e = parse_bj(end_raw)
    if not s:
        return start_raw.replace("T", " ")[:16]
    fmt = "%Y-%m-%d %H:%M"
    text = datetime.fromtimestamp(s, BJT).strftime(fmt)
    if e:
        ed = datetime.fromtimestamp(e, BJT)
        sd = datetime.fromtimestamp(s, BJT)
        text += "-" + (ed.strftime("%H:%M") if ed.date() == sd.date() else ed.strftime(fmt))
    return text


# ---------------------------------------------------------------- 后台任务

class Job:
    def __init__(self, job_id: str, kind: str):
        self.id = job_id
        self.kind = kind
        self.status = "running"
        self.exit_code = None
        self.output = deque(maxlen=500)
        self.started_at = time.time()
        self.ended_at = None
        self._proc = None

    def snapshot(self) -> dict:
        return {
            "id": self.id,
            "kind": self.kind,
            "status": self.status,
            "exit_code": self.exit_code,
            "output": list(self.output),
            "started_at": self.started_at,
            "ended_at": self.ended_at,
        }


class JobManager:
    def __init__(self):
        self._lock = threading.RLock()
        self._jobs: dict[str, Job] = {}
        self._seq = 0

    def start(self, kind: str, message: str = "") -> dict:
        with self._lock:
            for job in self._jobs.values():
                if job.kind == kind and job.status == "running":
                    return {"already_running": True, **job.snapshot()}
            self._seq += 1
            job_id = f"{kind}-{int(time.time())}-{self._seq}"
            job = Job(job_id, kind)
            self._jobs[job_id] = job
            for old_id in [k for k, v in self._jobs.items()
                           if v.ended_at and time.time() - v.ended_at > 1800]:
                self._jobs.pop(old_id, None)
        threading.Thread(target=self._run, args=(job, message), daemon=True).start()
        return {"already_running": False, **job.snapshot()}

    def _run(self, job: Job, message: str):
        if job.kind == "selftest":
            cmd = [sys.executable, "-u", str(ROOT / "selftest.py")]
        elif job.kind == "notify":
            cmd = [sys.executable, "-u", str(ROOT / "notify.py"),
                   message or "这是一条来自 Web 控制台的测试消息，收到说明通知通道正常。"]
        else:
            job.status = "failed"
            job.output.append("未知任务类型")
            job.ended_at = time.time()
            return
        env = os.environ.copy()
        env["PYTHONIOENCODING"] = "utf-8"
        env["PYTHONUNBUFFERED"] = "1"
        flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
        try:
            proc = subprocess.Popen(cmd, cwd=str(ROOT), stdout=subprocess.PIPE,
                                    stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                                    env=env, creationflags=flags)
            job._proc = proc
            if proc.stdout:
                for raw in iter(proc.stdout.readline, b""):
                    line = raw.decode("utf-8", "replace").rstrip("\r\n")
                    line = re.sub(r"\x1b\[[0-9;?]*[A-Za-z]", "", line)
                    job.output.append(line)
            code = proc.wait()
            job.exit_code = code
            job.status = "success" if code == 0 else "failed"
        except Exception as exc:
            job.output.append(f"任务执行失败：{exc}")
            job.status = "failed"
        finally:
            job.ended_at = time.time()

    def get(self, job_id: str) -> dict:
        with self._lock:
            job = self._jobs.get(job_id)
        if not job:
            raise ApiError("任务不存在或已过期", 404, "job_not_found")
        return job.snapshot()

    def latest(self, kind: str) -> dict | None:
        with self._lock:
            jobs = [j for j in self._jobs.values() if j.kind == kind]
        if not jobs:
            return None
        return max(jobs, key=lambda j: j.started_at).snapshot()


# ---------------------------------------------------------------- 状态汇总

LECTURES = LecturesService()
JOBS = JobManager()


def _friendly_exit(tail: list[str], code) -> str:
    joined = "\n".join(tail[-40:])
    if "缺少登录 Cookie" in joined:
        return "尚未填写登录 Cookie，请在「设置」中完成配置"
    if "Cookie 无效" in joined or "Cookie 已过期" in joined or "登录 Cookie 无效" in joined:
        return "登录 Cookie 已过期或无效，请重新抓取"
    if "未完成人脸采集" in joined:
        return "未完成人脸采集，请先在微信里完成采集"
    if "HTTP 500" in joined or "HTTP 503" in joined:
        return "平台暂时返回 5xx（可能是维护），请稍后再试"
    if code:
        return f"监控进程已退出（代码 {code}）"
    return "监控已停止"


def _config_stale(running: bool, st: dict, mgr: dict) -> bool:
    if not running:
        return False
    try:
        cfg_mtime = CONFIG_PATH.stat().st_mtime
    except OSError:
        return False
    started = float(st.get("started_at") or mgr.get("started_at") or 0)
    return bool(started and cfg_mtime > started + 1)


def build_state() -> dict:
    cfg = STORE.get()
    summary = config_summary(cfg)
    summary["exists"] = STORE.exists
    st = webstate.read(STATE_PATH) or {}
    mgr = MANAGER.snapshot()
    now = time.time()

    running = bool(mgr["running"])
    external = False
    phase = "stopped"
    if running:
        phase = st.get("phase") or "starting"
        if time.time() - float(st.get("updated_at") or 0) > 45:
            phase = "starting"
    elif st and pid_alive(st.get("pid")) and float(st.get("updated_at") or 0) > now - 25 \
            and st.get("phase") in ("starting", "monitoring"):
        running = True
        external = True
        phase = st.get("phase") or "monitoring"

    error = ""
    if not running:
        if st.get("phase") == "error" and st.get("stop_reason") and \
                (mgr["exit_code"] or 0) != 0:
            error = st.get("stop_reason")
        elif mgr["exit_code"] not in (None, 0):
            error = _friendly_exit(mgr.get("output_tail") or [], mgr["exit_code"])
        if not st:
            phase = "stopped"

    state_fresh = bool(st) and (now - float(st.get("updated_at") or 0) < 3600)
    runtime = st if state_fresh else {}
    active = list((runtime.get("active") or {}).values()) if running else []
    active.sort(key=lambda x: x.get("started_at") or 0, reverse=True)

    records = RECORDS.summary()
    limits = {}
    configured_limits = summary.get("class_level_limit") or {}
    levels = set(configured_limits) | set(records["by_level"])
    for level in levels:
        limits[level] = {
            "limit": int(configured_limits.get(level, 0)) if configured_limits else 0,
            "grabbed": int((records["by_level"].get(level) or {}).get("grabbed", 0)),
            "failed": int((records["by_level"].get(level) or {}).get("failed", 0)),
        }

    session = runtime.get("session") or {}
    setup = {
        "session": bool(summary.get("session_configured")),
        "notify": bool(summary["notify"]["feishu"] or summary["notify"]["email"]),
        "selftest": (JOBS.latest("selftest") or {}).get("status"),
        "config_exists": STORE.exists,
    }
    setup["ready"] = setup["session"]

    activity = []
    for item in (runtime.get("events") or []):
        activity.append({"kind": item.get("kind") or "info", "title": item.get("title"),
                         "detail": item.get("detail"), "at": item.get("at")})
    activity.sort(key=lambda x: x.get("at") or 0, reverse=True)

    return {
        "ok": True,
        "now": now,
        "server_now": now + float(session.get("offset") or 0),
        "version": APP_VERSION,
        "monitor": {
            "running": running,
            "external": external,
            "phase": phase,
            "pid": (st.get("pid") if external else mgr.get("pid")),
            "started_at": (st.get("started_at") if external else mgr.get("started_at")),
            "uptime": round(now - float(st.get("started_at") or mgr.get("started_at") or now), 1)
                       if running else 0,
            "exit_code": mgr.get("exit_code"),
            "error": error,
            "output_tail": (mgr.get("output_tail") or [])[-20:],
            "state_age": round(now - float(st.get("updated_at") or 0), 1) if st else None,
            "config_stale": _config_stale(running, st, mgr),
        },
        "session": {
            "configured": summary.get("session_configured"),
            "valid": session.get("valid"),
            "face": session.get("face"),
            "offset": session.get("offset", 0),
            "checked_at": session.get("checked_at"),
        },
        "config": summary,
        "setup": setup,
        "scan": runtime.get("last_scan"),
        "active": active,
        "successes": (runtime.get("successes") or [])[:20],
        "failures": (runtime.get("failures") or [])[:20],
        "skips": (runtime.get("skips") or [])[:20],
        "events": (runtime.get("events") or [])[:20],
        "activity": activity[:12],
        "notify_last": (runtime.get("notify") or {}).get("last"),
        "limits": limits,
        "records": records,
        "logs": {"exists": LOG_PATH.exists(),
                 "mtime": LOG_PATH.stat().st_mtime if LOG_PATH.exists() else None},
        "app": {"version": APP_VERSION, "root": str(ROOT),
                "python": sys.version.split()[0], "platform": sys.platform},
    }
