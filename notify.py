#!/usr/bin/env python3
"""通知通道：飞书自定义机器人（HTTPS 443）优先，邮件（SMTP）兜底。

飞书的 webhook 走 443，不碰被管控的 SMTP 端口，所以在公司/校园网络下通常可用。

配置（config.json）：
  "feishu": {"webhook": "https://open.feishu.cn/open-apis/bot/v2/hook/xxxx", "secret": "可选"}
  "email":  {...}            # 老配置项，保留作备用

飞书安全设置建议选「自定义关键词」，关键词填 高等讲堂（本模块发的每条消息都带这几个字）。
若选了「签名校验」，把 secret 填进 config 即可，本模块会自动加签。

测试（会真的发一条消息到群里）：
  python notify.py
  python notify.py "自定义测试内容"
"""
import base64
import hashlib
import hmac
import json
import os
import sys
import time
import urllib.error
import urllib.request

import mailer

CONFIG_PATH = "config.json"
TIMEOUT = 10
KEYWORD = "高等讲堂"        # 每条飞书消息都带这个前缀，配合「自定义关键词」安全设置

# 与 gdjt_client 保持一致：默认直连，不读 HTTP(S)_PROXY（飞书是国内服务，直连即可）
if os.environ.get("GDJT_USE_ENV_PROXY", "").strip() in ("1", "true", "yes"):
    _OPENER = urllib.request.build_opener()
else:
    _OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def gen_sign(secret: str, timestamp: str) -> str:
    """飞书签名校验：base64(HmacSHA256(key=f'{timestamp}\\n{secret}', data=''))。"""
    string_to_sign = f"{timestamp}\n{secret}"
    digest = hmac.new(string_to_sign.encode("utf-8"), b"", digestmod=hashlib.sha256).digest()
    return base64.b64encode(digest).decode("utf-8")


def send_feishu(webhook: str, secret: str, text: str, timeout: int = TIMEOUT) -> None:
    """发一条纯文本消息。失败抛异常（重试与提示由调用方负责）。"""
    payload = {"msg_type": "text", "content": {"text": text}}
    if secret:
        ts = str(int(time.time()))
        payload["timestamp"] = ts
        payload["sign"] = gen_sign(secret, ts)
    req = urllib.request.Request(
        webhook,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        method="POST",
        headers={"Content-Type": "application/json; charset=utf-8"},
    )
    with _OPENER.open(req, timeout=timeout) as r:
        raw = r.read()
    try:
        d = json.loads(raw.decode("utf-8", "replace"))
    except Exception:
        raise RuntimeError(f"飞书返回了非 JSON 内容: {raw[:120]!r}")
    code = d.get("code", d.get("StatusCode", 0))
    if code not in (0, "0", None):
        # 常见错误：19021 签名校验失败 / 19024 关键词不匹配 / 19001 参数错误
        raise RuntimeError(f"飞书返回错误 code={code} msg={d.get('msg') or d.get('StatusMessage') or d}")


def feishu_cfg(cfg):
    """返回 (webhook, secret)；未配置返回 ("", "")。兼容把飞书配置直接写在 config.feishu 下。"""
    f = cfg.get("feishu") or {}
    if not isinstance(f, dict):
        return "", ""
    return (str(f.get("webhook") or "").strip(), str(f.get("secret") or "").strip())


def _with_retry(fn, what, log=None, attempts=3, delays=(2, 5)):
    """执行 fn，失败后按 delays 间隔重试；最终失败返回 False 并记日志。"""
    last = None
    for i in range(attempts):
        try:
            fn()
            return True
        except Exception as e:
            last = e
            if i < attempts - 1:
                if log:
                    log.info("%s失败（第 %d/%d 次）：%s；%d 秒后重试",
                             what, i + 1, attempts, e, delays[min(i, len(delays) - 1)])
                time.sleep(delays[min(i, len(delays) - 1)])
    if log:
        log.error("%s最终失败：%s", what, last)
    return False


def send_all(cfg, subject, body, log=None, attempts=3):
    """按配置发通知。返回 {"tried": bool, "ok": bool, "feishu": bool|None, "email": bool|None}。

    feishu/email 为 None 表示该通道未配置。至少一个通道成功即 ok=True。
    """
    webhook, secret = feishu_cfg(cfg)
    email_cfg = cfg.get("email") or {}
    mail_ready = bool(email_cfg.get("sender") and email_cfg.get("sender_pwd"))

    res = {"tried": bool(webhook or mail_ready), "ok": False, "feishu": None, "email": None}
    if not res["tried"]:
        return res

    text = f"【{KEYWORD}】{subject}\n{body}"
    if webhook:
        res["feishu"] = _with_retry(lambda: send_feishu(webhook, secret, text),
                                    "飞书通知", log, attempts)
        if res["feishu"] and log:
            log.info("已发送飞书通知: %s", subject)
    if mail_ready:
        res["email"] = _with_retry(lambda: mailer.send_email(email_cfg, subject, text),
                                   "邮件通知", log, attempts)
        if res["email"] and log:
            log.info("已发送邮件通知: %s", subject)
    res["ok"] = bool(res["feishu"] or res["email"])
    return res


def main(argv):
    try:
        with open(CONFIG_PATH, encoding="utf-8") as f:
            cfg = json.load(f)
    except Exception as e:
        print(f"读取 {CONFIG_PATH} 失败: {e}")
        return 2

    webhook, secret = feishu_cfg(cfg)
    email_cfg = cfg.get("email") or {}
    print("飞书 webhook:", "已配置" if webhook else "未配置")
    print("飞书 secret :", "已配置" if secret else "未配置（安全设置为关键词时属正常）")
    print("邮件通道    :", "已配置" if email_cfg.get("sender") else "未配置")
    if not webhook and not email_cfg.get("sender"):
        print("两个通道都没配置，先在 config.json 里填 feishu.webhook")
        return 2

    msg = argv[1] if len(argv) > 1 else "这是一条测试消息，收到说明通知通道正常。"
    res = send_all(cfg, "[测试] 通知通道自检", msg, None)
    print("结果:", res)
    return 0 if res["ok"] else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
