#!/usr/bin/env python3
"""Web 控制台专用监控入口。

不修改 monitor.py：在运行时挂钩关键函数，把扫描统计、抢课进度、成功/失败、
跳过原因与通知结果写进 webui_state.json。命令行 `python main.py` 完全不受影响。

由 webui.py 启动；也可以手动运行：
    set GDJT_WEB_STATE=1 && python webui_monitor.py
"""
from __future__ import annotations

import os
import re
import sys

os.environ["GDJT_WEB_STATE"] = "1"
os.environ.setdefault("PYTHONIOENCODING", "utf-8")

import monitor                       # noqa: E402
import notify as notify_mod          # noqa: E402
import db                            # noqa: E402
import webstate                      # noqa: E402
from gdjt_client import GdjtClient   # noqa: E402

_last_text = {}


def _clean(text: str) -> str:
    return re.sub(r"\s+", " ", str(text or "")).strip()


def _open_ts(lecture: dict):
    try:
        return monitor.parse_server_time(lecture.get("TimeSigningUp") or "")
    except Exception:
        return None


def install() -> None:
    """把 monitor 的全局函数换成带状态上报的版本。只执行一次。"""
    if getattr(install, "_done", False):
        return
    install._done = True

    # --- 每轮扫描统计 ---
    orig_fetch = monitor.fetch_matching

    def fetch_matching(cfg, client, elig_cache, active):
        result = orig_fetch(cfg, client, elig_cache, active)
        lectures, counts, filtered_cond, filtered_elig = result
        webstate.set_scan(counts, len(lectures), len(active), filtered_cond, filtered_elig)
        return result

    monitor.fetch_matching = fetch_matching

    # --- 抢课线程启动 ---
    orig_grab = monitor.notify_and_grab

    def notify_and_grab(cfg, client, lec, log, active):
        uid = lec.get("DataId") or ""
        before = uid in active
        orig_grab(cfg, client, lec, log, active)
        if uid and uid in active and not before:
            try:
                remain = int(lec.get("Capacity") or 0) - int(lec.get("SignupNum") or 0)
            except Exception:
                remain = None
            webstate.grab_start(
                uid,
                title=monitor.with_level(lec.get("Cathedra") or uid, lec.get("ClassLevelName") or ""),
                level=lec.get("ClassLevelName") or "",
                remaining=remain,
                open_ts=_open_ts(lec),
                class_time=monitor.format_class_time(lec.get("LectureTimeStart"), lec.get("LectureTimeEnd")),
                venue=lec.get("Venue") or "",
            )

    monitor.notify_and_grab = notify_and_grab

    # --- 终端面板中的抢课进度 ---
    orig_dash_grab = monitor.dash_grab

    def dash_grab(uid, text):
        _last_text[uid] = _clean(text)
        webstate.grab_text(uid, text)
        return orig_dash_grab(uid, text)

    monitor.dash_grab = dash_grab

    orig_done = monitor.dash_grab_done

    def dash_grab_done(uid):
        webstate.grab_done(uid)
        _last_text.pop(uid, None)
        return orig_done(uid)

    monitor.dash_grab_done = dash_grab_done

    # --- 跳过原因 ---
    orig_note_once = monitor.note_once

    def note_once(key, log, msg):
        text = str(msg or "")
        if "跳过" in text or "下一轮继续尝试" in text or "不再重试" in text:
            webstate.skip(text)
        return orig_note_once(key, log, msg)

    monitor.note_once = note_once

    # --- 成功横幅：补齐上课时间、报名时间、地点 ---
    orig_banner = monitor.success_banner

    def success_banner(log, title, wd_cn, class_time, sign_up_time, venue):
        webstate.success(name=title, class_time=f"{class_time}（{wd_cn}）",
                         sign_up_time=sign_up_time, venue=venue, source="grab")
        return orig_banner(log, title, wd_cn, class_time, sign_up_time, venue)

    monitor.success_banner = success_banner

    # --- 终态失败入库（成功由 success_banner 上报，避免重复） ---
    orig_mark_failed = db.mark_failed

    def mark_failed(uid, name, weekday, class_level=""):
        webstate.failure(uid=uid, name=name, level=class_level,
                         reason=_last_text.get(uid, "平台判定为终态失败"))
        return orig_mark_failed(uid, name, weekday, class_level)

    db.mark_failed = mark_failed

    # --- 警告横幅 ---
    orig_warn = monitor.warn_banner

    def warn_banner(log, title, lines):
        webstate.event("warn", title, " / ".join(str(x) for x in (lines or [])[:2]))
        return orig_warn(log, title, lines)

    monitor.warn_banner = warn_banner

    # --- 通知结果 ---
    orig_send = notify_mod.send_all

    def send_all(cfg, subject, body, log=None, attempts=3):
        res = orig_send(cfg, subject, body, log, attempts)
        webstate.notify_result(res, subject)
        return res

    notify_mod.send_all = send_all

    # --- 会话 / 人脸 / 服务器时钟 ---
    orig_list = GdjtClient.get_lecture_list

    def get_lecture_list(self, *args, **kwargs):
        data = orig_list(self, *args, **kwargs)
        try:
            webstate.set_session(valid=(data.get("state") == "success"),
                                 offset=self.server_offset,
                                 server_time=getattr(self, "last_server_time", None))
        except Exception:
            pass
        return data

    GdjtClient.get_lecture_list = get_lecture_list

    orig_face = GdjtClient.is_finish_face

    def is_finish_face(self):
        ok = orig_face(self)
        try:
            webstate.set_session(face=bool(ok))
        except Exception:
            pass
        return ok

    GdjtClient.is_finish_face = is_finish_face

    # 让日志文件继续写 monitor.log，终端输出由 webui 捕获
    print("[webui-monitor] 状态桥已安装", flush=True)


def run() -> int:
    install()
    webstate.boot(os.getpid())
    try:
        monitor.main()
    except KeyboardInterrupt:
        webstate.stopped("已手动停止")
        return 0
    except SystemExit as e:
        code = e.code if isinstance(e.code, int) else (0 if e.code is None else 1)
        webstate.stopped("监控进程退出", exit_code=code or None)
        return code
    except BaseException as e:  # noqa: BLE001 - 子进程需要把异常写进状态
        webstate.stopped(f"监控进程异常：{e}", exit_code=1)
        raise
    else:
        webstate.stopped("监控已结束")
        return 0


if __name__ == "__main__":
    sys.exit(run())
