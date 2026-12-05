"""Web 控制台后端：配置、监控进程、讲座、记录、任务与状态汇总。

由 webui.py 引入；不直接对外提供端口。
"""
from __future__ import annotations

import copy
import json
import os
import re
import sqlite3
import subprocess
import sys
import threading
import time
from collections import deque
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent
WEB_DIR = ROOT / "web"
CONFIG_PATH = ROOT / "config.json"
EXAMPLE_PATH = ROOT / "config.example.json"
DB_PATH = ROOT / "course_status.db"
LOG_PATH = ROOT / "monitor.log"
STATE_PATH = ROOT / "webui_state.json"
OUT_PATH = ROOT / "webui_monitor.out"

BJT = timezone(timedelta(hours=8))
APP_VERSION = "1.0.0"

os.chdir(ROOT)

import webstate          # noqa: E402


class ApiError(Exception):
    def __init__(self, message: str, status: int = 400, code: str = "bad_request"):
        super().__init__(message)
        self.message = message
        self.status = status
        self.code = code


# ---------------------------------------------------------------- 通用工具

def _json_safe(value):
    if isinstance(value, dict):
        return {str(k): _json_safe(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_safe(v) for v in value]
    if isinstance(value, float) and (value != value or value in (float("inf"), float("-inf"))):
        return None
    return value


def parse_bj(text) -> float | None:
    """把平台返回的本地时间（无时区）按北京时间解析为 epoch。"""
    s = str(text or "").strip()
    if not s:
        return None
    try:
        dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        try:
            dt = datetime.fromisoformat(s[:26] + s[27:] if len(s) > 26 else s)
        except ValueError:
            return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=BJT)
    return dt.timestamp()


def tail_text(path: Path, lines: int = 200, max_bytes: int = 262144) -> dict:
    info = {"exists": False, "lines": [], "size": 0, "mtime": None}
    try:
        size = path.stat().st_size
    except OSError:
        return info
    info.update(exists=True, size=size, mtime=path.stat().st_mtime)
    try:
        with path.open("rb") as fh:
            offset = max(0, size - max_bytes)
            fh.seek(offset)
            raw = fh.read()
        text = raw.decode("utf-8", "replace")
        text = re.sub(r"\x1b\[[0-9;?]*[A-Za-z]", "", text)
        rows = text.splitlines()
        if offset > 0:
            rows = rows[1:]
        info["lines"] = rows[-lines:]
        info["truncated"] = size > max_bytes or len(rows) > lines
    except OSError:
        pass
    return info


def atomic_write_json(path: Path, data) -> None:
    tmp = path.with_suffix(path.suffix + f".{os.getpid()}.tmp")
    tmp.write_text(json.dumps(_json_safe(data), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp, path)


def is_placeholder(value, kind: str = "") -> bool:
    v = str(value or "").strip()
    if not v:
        return True
    weak = ("填写", "你的", "示例", "xxxx", "第1步", "若机器人", "飞书群机器人",
            "邮箱授权码（不是登录密码）", "抓不到可留空")
    if any(w in v for w in weak):
        return True
    if kind == "webhook" and not v.startswith(("http://", "https://")):
        return True
    return False


def pid_alive(pid) -> bool:
    try:
        pid = int(pid)
    except Exception:
        return False
    if pid <= 0:
        return False
    if os.name == "nt":
        import ctypes
        kernel32 = ctypes.windll.kernel32
        handle = kernel32.OpenProcess(0x1000, False, pid)
        if not handle:
            return False
        try:
            code = ctypes.c_ulong()
            ok = kernel32.GetExitCodeProcess(handle, ctypes.byref(code))
            return bool(ok and code.value == 259)
        finally:
            kernel32.CloseHandle(handle)
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def _default_config() -> dict:
    if EXAMPLE_PATH.exists():
        try:
            return json.loads(EXAMPLE_PATH.read_text(encoding="utf-8-sig"))
        except Exception:
            pass
    return {
        "session": {"pg_asp_session_id": "", "pg_asp_weixin_code_id": "", "token": ""},
        "authorization": "",
        "poll_interval": 5,
        "poll_jitter": {"enabled": True, "min": 1, "max": 3},
        "grab_retry_interval": 0.5,
        "startup_retry_interval": 60,
        "target_weekdays": "all",
        "target_campus": "四平路校区",
        "class_level_limit": {"校级": 2, "院级": 5},
        "grab_prepare_lead_seconds": 180,
        "feishu": {"webhook": "", "secret": ""},
        "email": {"smtp_server": "smtp.163.com", "smtp_port": 465, "sender": "",
                  "sender_pwd": "", "receiver": ""},
        "log_path": "./monitor.log",
    }


# ---------------------------------------------------------------- 配置

class ConfigStore:
    def __init__(self):
        self._lock = threading.RLock()
        self._cache = None
        self._mtime = None

    def get(self) -> dict:
        with self._lock:
            try:
                mtime = CONFIG_PATH.stat().st_mtime
            except OSError:
                mtime = None
            if self._cache is not None and mtime == self._mtime:
                return copy.deepcopy(self._cache)
            if mtime is None:
                cfg = _default_config()
            else:
                try:
                    cfg = json.loads(CONFIG_PATH.read_text(encoding="utf-8-sig"))
                except Exception as exc:
                    raise ApiError(f"config.json 不是合法 JSON：{exc}", 500, "config_invalid")
            self._cache = cfg
            self._mtime = mtime
            return copy.deepcopy(cfg)

    @property
    def exists(self) -> bool:
        return CONFIG_PATH.exists()

    def save(self, incoming: dict) -> dict:
        if not isinstance(incoming, dict):
            raise ApiError("配置格式错误", 400, "config_invalid")
        base = _default_config()
        merged = _deep_merge(base, copy.deepcopy(incoming))
        normalized = validate_config(merged)
        with self._lock:
            atomic_write_json(CONFIG_PATH, normalized)
            self._cache = normalized
            try:
                self._mtime = CONFIG_PATH.stat().st_mtime
            except OSError:
                self._mtime = None
        return copy.deepcopy(normalized)

    def invalidate(self):
        with self._lock:
            self._cache = None
            self._mtime = None


def _deep_merge(base, extra):
    if not isinstance(base, dict) or not isinstance(extra, dict):
        return extra
    out = copy.deepcopy(base)
    for k, v in extra.items():
        if k in out and isinstance(out[k], dict) and isinstance(v, dict):
            out[k] = _deep_merge(out[k], v)
        else:
            out[k] = copy.deepcopy(v)
    return out


def _text(mapping, key, limit=8000) -> str:
    value = mapping.get(key, "")
    if value is None:
        return ""
    if not isinstance(value, (str, int, float)):
        raise ApiError(f"{key} 应为文本", 400, "config_invalid")
    value = str(value).strip()
    if len(value) > limit:
        raise ApiError(f"{key} 过长（最多 {limit} 字符）", 400, "config_invalid")
    return value


def _int(value, lo, hi, name):
    try:
        n = int(round(float(value)))
    except (TypeError, ValueError):
        raise ApiError(f"{name} 需要是数字", 400, "config_invalid")
    return max(lo, min(hi, n))


def _float(value, lo, hi, name):
    try:
        n = float(value)
    except (TypeError, ValueError):
        raise ApiError(f"{name} 需要是数字", 400, "config_invalid")
    return round(max(lo, min(hi, n)), 2)


def validate_config(cfg: dict) -> dict:
    if not isinstance(cfg.get("session"), dict):
        cfg["session"] = {}
    session = cfg["session"]
    for key in ("pg_asp_session_id", "pg_asp_weixin_code_id", "token"):
        session[key] = _text(session, key)
    cfg["authorization"] = _text(cfg, "authorization", 5000)
    cfg["poll_interval"] = _float(cfg.get("poll_interval", 5), 1, 120, "轮询间隔")
    jitter = cfg.get("poll_jitter")
    if not isinstance(jitter, dict):
        jitter = {"enabled": True, "min": 1, "max": 3}
    jitter["enabled"] = bool(jitter.get("enabled", True))
    lo = _int(jitter.get("min", 1), 0, 120, "抖动下限")
    hi = _int(jitter.get("max", 3), 0, 120, "抖动上限")
    if lo > hi:
        lo, hi = hi, lo
    jitter["min"], jitter["max"] = lo, hi
    cfg["poll_jitter"] = jitter
    cfg["grab_retry_interval"] = _float(cfg.get("grab_retry_interval", 0.5), 0.1, 10, "抢课提交间隔")
    cfg["startup_retry_interval"] = _int(cfg.get("startup_retry_interval", 60), 5, 3600, "启动重试间隔")
    cfg["grab_prepare_lead_seconds"] = _int(cfg.get("grab_prepare_lead_seconds", 180), 0, 3600, "提前准备秒数")

    weekdays = cfg.get("target_weekdays", "all")
    if weekdays != "all":
        if not isinstance(weekdays, list) or not weekdays:
            raise ApiError("目标星期至少选择一天，或选择「不限」", 400, "config_invalid")
        try:
            weekdays = sorted({int(x) for x in weekdays if 1 <= int(x) <= 7})
        except (TypeError, ValueError):
            raise ApiError("目标星期格式错误", 400, "config_invalid")
        if not weekdays:
            raise ApiError("目标星期至少选择一天，或选择「不限」", 400, "config_invalid")
    cfg["target_weekdays"] = weekdays
    cfg["target_campus"] = _text(cfg, "target_campus", 80)

    limits = cfg.get("class_level_limit")
    if not isinstance(limits, dict):
        limits = {}
    clean_limits = {}
    for level, value in limits.items():
        level = str(level).strip()[:20]
        if not level:
            continue
        clean_limits[level] = _int(value, 0, 99, f"{level}限抢数量")
    cfg["class_level_limit"] = clean_limits

    for key in ("feishu", "email", "terminal_fun"):
        if not isinstance(cfg.get(key), dict):
            cfg[key] = {}
    feishu = cfg["feishu"]
    feishu["webhook"] = _text(feishu, "webhook", 1000)
    feishu["secret"] = _text(feishu, "secret", 1000)
    if feishu["webhook"] and not feishu["webhook"].startswith(("http://", "https://")):
        if is_placeholder(feishu["webhook"], "webhook"):
            feishu["webhook"] = ""
        else:
            raise ApiError("飞书 Webhook 需要以 https:// 开头", 400, "config_invalid")
    email = cfg["email"]
    email["smtp_server"] = _text(email, "smtp_server", 200)
    email["smtp_port"] = _int(email.get("smtp_port", 465), 1, 65535, "SMTP 端口")
    for key in ("sender", "sender_pwd", "receiver"):
        email[key] = _text(email, key, 500)
    cfg["log_path"] = _text(cfg, "log_path", 500) or "./monitor.log"
    return cfg


def public_config(cfg: dict) -> dict:
    """给前端展示用的配置：把示例文件里的占位文案清空，避免看起来像已填好。"""
    out = copy.deepcopy(cfg)
    session = out.get("session")
    if isinstance(session, dict):
        for key in ("pg_asp_session_id", "pg_asp_weixin_code_id", "token"):
            if is_placeholder(session.get(key)):
                session[key] = ""
    feishu = out.get("feishu")
    if isinstance(feishu, dict):
        if is_placeholder(feishu.get("webhook"), "webhook"):
            feishu["webhook"] = ""
        if is_placeholder(feishu.get("secret")):
            feishu["secret"] = ""
    email = out.get("email")
    if isinstance(email, dict):
        for key in ("sender", "sender_pwd", "receiver"):
            if is_placeholder(email.get(key)):
                email[key] = ""
    return out


def config_summary(cfg: dict) -> dict:
    session = cfg.get("session") or {}
    feishu = cfg.get("feishu") or {}
    email = cfg.get("email") or {}
    sid = str(session.get("pg_asp_session_id") or "")
    limits = cfg.get("class_level_limit") if isinstance(cfg.get("class_level_limit"), dict) else {}
    return {
        "session_configured": not is_placeholder(sid),
        "notify": {
            "feishu": not is_placeholder(feishu.get("webhook"), "webhook"),
            "email": (not is_placeholder(email.get("sender"))
                      and not is_placeholder(email.get("sender_pwd"))),
            "feishu_signed": (bool(str(feishu.get("secret") or "").strip())
                              and not is_placeholder(feishu.get("secret"))),
        },
        "poll_interval": cfg.get("poll_interval", 5),
        "poll_jitter": cfg.get("poll_jitter") or {"enabled": False, "min": 0, "max": 0},
        "grab_retry_interval": cfg.get("grab_retry_interval", 0.5),
        "startup_retry_interval": cfg.get("startup_retry_interval", 60),
        "grab_prepare_lead_seconds": cfg.get("grab_prepare_lead_seconds", 180),
        "target_weekdays": cfg.get("target_weekdays", "all"),
        "target_campus": cfg.get("target_campus", ""),
        "class_level_limit": limits,
        "log_path": cfg.get("log_path", "./monitor.log"),
    }


# ---------------------------------------------------------------- 监控进程

class MonitorManager:
    def __init__(self):
        self._lock = threading.RLock()
        self.proc: subprocess.Popen | None = None
        self.started_at = None
        self.exit_code = None
        self._output = deque(maxlen=400)
        self._reader = None
        self._out_handle = None

    def running(self) -> bool:
        with self._lock:
            return bool(self.proc and self.proc.poll() is None)

    def snapshot(self) -> dict:
        with self._lock:
            running = bool(self.proc and self.proc.poll() is None)
            if self.proc and not running and self.exit_code is None:
                self.exit_code = self.proc.returncode
            return {
                "running": running,
                "pid": self.proc.pid if self.proc else None,
                "started_at": self.started_at,
                "uptime": round(time.time() - self.started_at, 1) if running and self.started_at else 0,
                "exit_code": self.exit_code,
                "output_tail": list(self._output)[-30:],
            }

    def start(self) -> dict:
        with self._lock:
            if self.proc and self.proc.poll() is None:
                raise ApiError("监控已在运行", 409, "already_running")
            cfg = STORE.get()
            sid = str((cfg.get("session") or {}).get("pg_asp_session_id") or "")
            if is_placeholder(sid):
                raise ApiError("还没有配置登录 Cookie，请先在「设置」里填写或重新抓取", 400, "no_session")
            external = _external_state()
            if external and pid_alive(external.get("pid")) and external.get("phase") in ("starting", "monitoring") \
                    and time.time() - float(external.get("updated_at") or 0) < 25:
                raise ApiError(
                    f"检测到另一个监控进程（PID {external.get('pid')}）正在运行，请先在它的终端停止，避免重复抢课",
                    409, "external_running")
            try:
                STATE_PATH.unlink()
            except OSError:
                pass
            env = os.environ.copy()
            env["GDJT_WEB_STATE"] = "1"
            env["GDJT_WEB_STATE_PATH"] = str(STATE_PATH)
            env["PYTHONIOENCODING"] = "utf-8"
            env["PYTHONUNBUFFERED"] = "1"
            self._output.clear()
            self.exit_code = None
            self.started_at = time.time()
            try:
                self._out_handle = OUT_PATH.open("w", encoding="utf-8", buffering=1)
            except OSError:
                self._out_handle = None
            flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
            self.proc = subprocess.Popen(
                [sys.executable, "-u", str(ROOT / "webui_monitor.py")],
                cwd=str(ROOT), stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                stdin=subprocess.DEVNULL, env=env, creationflags=flags,
            )
            self._reader = threading.Thread(target=self._read_output, args=(self.proc,),
                                            name="monitor-output", daemon=True)
            self._reader.start()
            return self.snapshot()

    def _read_output(self, proc):
        stream = proc.stdout
        if not stream:
            return
        try:
            for raw in iter(stream.readline, b""):
                line = raw.decode("utf-8", "replace").rstrip("\r\n")
                line = re.sub(r"\x1b\[[0-9;?]*[A-Za-z]", "", line)
                with self._lock:
                    self._output.append(line)
                    if self._out_handle:
                        try:
                            self._out_handle.write(line + "\n")
                        except OSError:
                            pass
        except Exception:
            pass
        finally:
            try:
                stream.close()
            except Exception:
                pass
            code = proc.wait()
            with self._lock:
                self.exit_code = code
                if self._out_handle:
                    try:
                        self._out_handle.close()
                    except Exception:
                        pass
                    self._out_handle = None

    def stop(self) -> dict:
        with self._lock:
            proc = self.proc
        if not proc or proc.poll() is not None:
            return self.snapshot()
        try:
            proc.terminate()
        except Exception:
            pass
        try:
            proc.wait(timeout=4)
        except subprocess.TimeoutExpired:
            try:
                proc.kill()
            except Exception:
                pass
            try:
                proc.wait(timeout=2)
            except Exception:
                pass
        with self._lock:
            self.exit_code = proc.returncode
        return self.snapshot()

    def restart(self) -> dict:
        self.stop()
        time.sleep(0.2)
        return self.start()


def _external_state() -> dict | None:
    st = webstate.read(STATE_PATH)
    if not st:
        return None
    return st


# ---------------------------------------------------------------- 课程记录

class RecordStore:
    def __init__(self):
        self._lock = threading.RLock()
        self._cache = []
        self._cache_at = 0

    def _connect(self):
        if not DB_PATH.exists():
            return None
        conn = sqlite3.connect(str(DB_PATH), timeout=4)
        conn.row_factory = sqlite3.Row
        return conn

    def all(self, use_cache=True) -> list[dict]:
        with self._lock:
            if use_cache and time.time() - self._cache_at < 3:
                return copy.deepcopy(self._cache)
        if not DB_PATH.exists():
            rows = []
        else:
            conn = self._connect()
            rows = []
            if conn:
                try:
                    for row in conn.execute(
                            "SELECT course_uid, course_name, weekday, class_level, grabbed, grab_time "
                            "FROM course_record WHERE grabbed IN (1,-1) "
                            "ORDER BY COALESCE(grab_time,'') DESC"):
                        rows.append(dict(row))
                except sqlite3.Error as exc:
                    raise ApiError(f"读取 course_status.db 失败：{exc}", 500, "db_error")
                finally:
                    conn.close()
        with self._lock:
            self._cache = rows
            self._cache_at = time.time()
        return copy.deepcopy(rows)

    def summary(self) -> dict:
        rows = self.all()
        by_level = {}
        grabbed = failed = 0
        for row in rows:
            level = row.get("class_level") or "未分级"
            binfo = by_level.setdefault(level, {"grabbed": 0, "failed": 0})
            if row.get("grabbed") == 1:
                grabbed += 1
                binfo["grabbed"] += 1
            elif row.get("grabbed") == -1:
                failed += 1
                binfo["failed"] += 1
        return {"grabbed": grabbed, "failed": failed, "total": len(rows), "by_level": by_level}

    def delete(self, scope: str, uid: str = "") -> int:
        if not DB_PATH.exists():
            return 0
        conn = self._connect()
        if not conn:
            return 0
        try:
            if scope == "uid":
                cur = conn.execute("DELETE FROM course_record WHERE course_uid=?", (uid,))
            elif scope == "grabbed":
                cur = conn.execute("DELETE FROM course_record WHERE grabbed=1")
            elif scope == "failed":
                cur = conn.execute("DELETE FROM course_record WHERE grabbed=-1")
            elif scope == "all":
                cur = conn.execute("DELETE FROM course_record")
            else:
                raise ApiError("未知的清除范围", 400)
            conn.commit()
            count = max(0, cur.rowcount)
        finally:
            conn.close()
        with self._lock:
            self._cache_at = 0
        return count

STORE = ConfigStore()
RECORDS = RecordStore()
MANAGER = MonitorManager()
