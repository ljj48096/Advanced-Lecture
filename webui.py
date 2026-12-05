#!/usr/bin/env python3
"""同济高等讲堂 · Web 控制台的 HTTP 服务与启动入口。

配置、监控进程、讲座、记录、任务与状态汇总在 webui_core.py。
"""
from __future__ import annotations

import argparse
import json
import mimetypes
import sys
import threading
import urllib.parse
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from webui_core import (
    APP_VERSION, LOG_PATH, OUT_PATH, WEB_DIR, ApiError, MANAGER, RECORDS, STORE,
    _json_safe, config_summary, public_config, tail_text,
)
from webui_services import JOBS, LECTURES, build_state

MAX_BODY = 2 * 1024 * 1024


# ---------------------------------------------------------------- HTTP

class Handler(BaseHTTPRequestHandler):
    server_version = "GdjtConsole/1.0"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        pass

    def _headers(self, status: int, content_type: str, length: int | None = None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        if length is not None:
            self.send_header("Content-Length", str(length))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy",
                         "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; "
                         "script-src 'self'; connect-src 'self'; font-src 'self'; base-uri 'none'; "
                         "form-action 'self'; frame-ancestors 'none'")
        self.end_headers()

    def _json(self, status: int, payload):
        body = json.dumps(_json_safe(payload), ensure_ascii=False).encode("utf-8")
        self._headers(status, "application/json; charset=utf-8", len(body))
        self.wfile.write(body)

    def _error(self, exc: ApiError):
        self._json(exc.status, {"ok": False, "error": exc.message, "code": exc.code})

    def _body(self) -> dict:
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length > MAX_BODY:
            raise ApiError("请求体过大", 413)
        raw = self.rfile.read(length) if length else b"{}"
        if not raw:
            return {}
        try:
            data = json.loads(raw.decode("utf-8"))
        except Exception:
            raise ApiError("请求不是合法 JSON", 400, "bad_json")
        if not isinstance(data, dict):
            raise ApiError("请求体应为 JSON 对象", 400, "bad_json")
        return data

    def do_GET(self):
        self._dispatch("GET")

    def do_POST(self):
        self._dispatch("POST")

    def do_PUT(self):
        self._dispatch("PUT")

    def do_DELETE(self):
        self._dispatch("DELETE")

    def _dispatch(self, method):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        query = urllib.parse.parse_qs(parsed.query)
        try:
            if path.startswith("/api/"):
                return self._api(method, path, query)
            if method != "GET":
                raise ApiError("不支持的请求", 405)
            return self._static(path)
        except ApiError as exc:
            self._error(exc)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as exc:
            import traceback
            traceback.print_exc()
            self._error(ApiError(f"服务器内部错误：{exc}", 500, "internal"))

    def _api(self, method, path, query):
        if method == "GET" and path == "/api/state":
            return self._json(200, build_state())
        if method == "GET" and path == "/api/health":
            return self._json(200, {"ok": True, "version": APP_VERSION,
                                    "running": MANAGER.running()})
        if method == "GET" and path == "/api/config":
            cfg = STORE.get()
            return self._json(200, {"ok": True, "config": public_config(cfg), "exists": STORE.exists,
                                    "summary": config_summary(cfg)})
        if method == "PUT" and path == "/api/config":
            body = self._body()
            saved = STORE.save(body.get("config", body))
            LECTURES.invalidate()
            return self._json(200, {"ok": True, "config": saved,
                                    "summary": config_summary(saved),
                                    "restart_required": MANAGER.running()})
        if method == "POST" and path == "/api/monitor/start":
            return self._json(200, {"ok": True, "monitor": MANAGER.start()})
        if method == "POST" and path == "/api/monitor/stop":
            return self._json(200, {"ok": True, "monitor": MANAGER.stop()})
        if method == "POST" and path == "/api/monitor/restart":
            STORE.invalidate()
            return self._json(200, {"ok": True, "monitor": MANAGER.restart()})
        if method == "GET" and path == "/api/lectures":
            force = str((query.get("refresh") or ["0"])[0]).lower() in ("1", "true", "yes")
            return self._json(200, LECTURES.get(force=force))
        if method == "POST" and path == "/api/lectures/probe":
            body = self._body()
            result = LECTURES.probe(body.get("uid") or "")
            return self._json(200, {"ok": True, "probe": result})
        if method == "GET" and path == "/api/records":
            return self._json(200, {"ok": True, "records": RECORDS.all(use_cache=False),
                                    "summary": RECORDS.summary()})
        if method == "POST" and path == "/api/records/delete":
            body = self._body()
            uid = str(body.get("uid") or "").strip()
            if not uid:
                raise ApiError("缺少记录 ID", 400)
            count = RECORDS.delete("uid", uid)
            return self._json(200, {"ok": True, "deleted": count, "summary": RECORDS.summary()})
        if method == "POST" and path == "/api/records/clear":
            body = self._body()
            scope = str(body.get("scope") or "")
            count = RECORDS.delete(scope)
            return self._json(200, {"ok": True, "deleted": count, "summary": RECORDS.summary()})
        if method == "GET" and path == "/api/logs":
            try:
                lines = int((query.get("lines") or ["300"])[0])
            except ValueError:
                lines = 300
            lines = max(20, min(2000, lines))
            return self._json(200, {"ok": True, **tail_text(LOG_PATH, lines=lines)})
        if method == "GET" and path == "/api/monitor/output":
            return self._json(200, {"ok": True, **tail_text(OUT_PATH, lines=80)})
        if method == "POST" and path == "/api/jobs":
            body = self._body()
            kind = str(body.get("kind") or "")
            if kind not in ("selftest", "notify"):
                raise ApiError("未知任务类型", 400)
            job = JOBS.start(kind, str(body.get("message") or ""))
            return self._json(200, {"ok": True, "job": job})
        if method == "GET" and path.startswith("/api/jobs/"):
            job_id = urllib.parse.unquote(path[len("/api/jobs/"):])
            return self._json(200, {"ok": True, "job": JOBS.get(job_id)})
        if method == "GET" and path == "/api/jobs":
            return self._json(200, {"ok": True, "selftest": JOBS.latest("selftest"),
                                    "notify": JOBS.latest("notify")})
        raise ApiError("接口不存在", 404, "not_found")

    def _static(self, path):
        if path in ("/", "/index.html"):
            rel = "index.html"
        elif path == "/preview":
            rel = "preview.html"
        else:
            rel = urllib.parse.unquote(path.lstrip("/"))
        target = (WEB_DIR / rel).resolve()
        try:
            target.relative_to(WEB_DIR.resolve())
        except ValueError:
            raise ApiError("文件不存在", 404)
        if not target.is_file():
            raise ApiError("文件不存在", 404)
        data = target.read_bytes()
        ctype = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        if target.suffix in (".js", ".mjs"):
            ctype = "text/javascript; charset=utf-8"
        elif target.suffix == ".css":
            ctype = "text/css; charset=utf-8"
        elif target.suffix == ".json":
            ctype = "application/json; charset=utf-8"
        elif target.suffix == ".html":
            ctype = "text/html; charset=utf-8"
        elif target.suffix == ".svg":
            ctype = "image/svg+xml"
        self._headers(200, ctype, len(data))
        if self.command != "HEAD":
            self.wfile.write(data)


class ConsoleServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def main(argv=None) -> int:
    import argparse
    parser = argparse.ArgumentParser(description="同济高等讲堂 Web 控制台")
    parser.add_argument("--host", default="127.0.0.1", help="监听地址（默认仅本机）")
    parser.add_argument("--port", type=int, default=8765, help="监听端口（默认 8765）")
    parser.add_argument("--no-open", action="store_true", help="不自动打开浏览器")
    args = parser.parse_args(argv)

    server = None
    last_error = None
    for port in range(args.port, args.port + 12):
        try:
            server = ConsoleServer((args.host, port), Handler)
            break
        except OSError as exc:
            last_error = exc
    if not server:
        print(f"无法监听端口 {args.port}..{args.port + 11}: {last_error}", file=sys.stderr)
        return 1

    port = server.server_address[1]
    url = f"http://{'127.0.0.1' if args.host in ('0.0.0.0', '') else args.host}:{port}/"
    print("=" * 58)
    print("  同济高等讲堂 · 控制台")
    print(f"  {url}")
    print("  仅监听本机；Ctrl+C 停止控制台（同时停止由它启动的监控）")
    print("=" * 58)
    if not args.no_open:
        threading.Timer(0.7, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever(poll_interval=0.5)
    except KeyboardInterrupt:
        print("\n正在关闭控制台…")
    finally:
        if MANAGER.running():
            MANAGER.stop()
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
