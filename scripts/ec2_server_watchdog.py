#!/usr/bin/env python3
"""
ec2_server_watchdog.py — Standalone Zero-Dependency Server-Down Watchdog
-------------------------------------------------------------------------
Monitors http://127.0.0.1:8000/api/health externally so that even if uvicorn/FastAPI
crashes completely or stops responding on AWS EC2, the Admin receives an instant
HTML emergency alert (with official Header, Footer, and 1-Click Send to All People button)
strictly ONLY when the server actually stops working (edge-triggered, zero spam when healthy).

Recommended EC2 crontab (ubuntu user, runs every minute):
  * * * * * /usr/bin/python3 /var/www/leetcode-tracker/scripts/ec2_server_watchdog.py >/dev/null 2>&1
"""

import json
import os
import smtplib
import ssl
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone, timedelta
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText

HEALTH_URL = os.environ.get("WATCHDOG_HEALTH_URL", "http://127.0.0.1:8000/api/health")
STATE_FILE = os.environ.get("WATCHDOG_STATE_FILE", "/tmp/leetcode_ec2_watchdog_state.json")
ENV_FILE = os.environ.get("WATCHDOG_ENV_FILE", "/var/www/leetcode-tracker/.env")
PORTAL_URL = os.environ.get("FRONTEND_ORIGIN", "https://nandha-leetcode.duckdns.org").rstrip("/")
COOLDOWN_SECONDS = 1800  # 30 minutes deduplication while server stays down
IST = timezone(timedelta(hours=5, minutes=30))


def _load_dotenv(path: str) -> dict:
    vals = {}
    if not os.path.exists(path):
        return vals
    try:
        with open(path, "r", encoding="utf-8") as fh:
            for line in fh:
                s = line.strip()
                if not s or s.startswith("#") or "=" not in s:
                    continue
                k, v = s.split("=", 1)
                vals[k.strip()] = v.strip().strip('"').strip("'")
    except Exception:
        pass
    return vals


def _probe_health() -> tuple:
    for attempt in range(2):
        try:
            req = urllib.request.Request(HEALTH_URL, headers={"User-Agent": "NEC-EC2-Watchdog/1.0"})
            with urllib.request.urlopen(req, timeout=4.0) as resp:
                if 200 <= resp.status < 500:
                    return True, None
                err = f"HTTP {resp.status}"
        except Exception as exc:
            err = str(exc)
        if attempt == 0:
            time.sleep(2.0)
    return False, err


def _build_html(err_detail: str, ts_ist: str) -> str:
    broadcast_url = f"{PORTAL_URL}/#/system-health"
    return f"""<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="background:#f4f7f6;margin:0;padding:20px 0;font-family:Arial,Helvetica,sans-serif;">
  <table role="presentation" align="center" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:8px;overflow:hidden;box-shadow:0 4px 6px rgba(0,0,0,0.05);">
    <tr>
      <td style="background:#0f172a;padding:24px;text-align:center;border-bottom:4px solid #dc2626;">
        <img src="https://files.catbox.moe/ylpqjc.png" alt="Nandha Engineering College Logo" width="100" style="width:100px;height:auto;margin:0 auto 12px auto;display:block;border-radius:50%;" />
        <h1 style="color:#ffffff;margin:0;font-size:18px;font-weight:700;">Nandha Engineering College</h1>
        <div style="color:#38bdf8;margin-top:4px;font-size:14px;">LeetCode Intelligence System &bull; Server Watchdog</div>
      </td>
    </tr>
    <tr>
      <td style="padding:28px 22px;color:#1e293b;font-size:14px;line-height:1.6;">
        <div style="background:#fef2f2;border:1px solid #fecaca;border-left:5px solid #dc2626;border-radius:6px;padding:14px 16px;margin-bottom:18px;">
          <strong style="color:#b91c1c;text-transform:uppercase;font-size:12px;">CRITICAL &bull; SERVER UNREACHABLE</strong><br/>
          <span style="color:#7f1d1d;font-weight:700;font-size:15px;">Backend API Server failed health checks on port 8000</span>
        </div>
        <p><strong>Time (IST):</strong> {ts_ist}<br/>
        <strong>Probe URL:</strong> {HEALTH_URL}<br/>
        <strong>Error:</strong> <code>{err_detail}</code></p>
        <p>Please check <code>sudo systemctl status leetcode-tracker.service</code> on EC2, or tap below once portal loads to send an announcement to all users.</p>
        <div style="text-align:center;margin:22px 0;">
          <a href="{broadcast_url}" style="display:inline-block;background:#dc2626;color:#ffffff;text-decoration:none;padding:13px 26px;border-radius:8px;font-weight:700;">Open Emergency Broadcast Console</a>
        </div>
      </td>
    </tr>
    <tr>
      <td style="background:#f8fafc;padding:20px 16px;text-align:center;font-size:12px;color:#334155;border-top:1px solid #e2e8f0;">
        <p style="margin:0 0 4px 0;font-weight:700;color:#1e293b;">Nandha Engineering College &bull; LeetCode Intelligence System</p>
        <p style="margin:0;">Automated Fault-Only Server Watchdog Alert &bull; Do Not Reply</p>
      </td>
    </tr>
  </table>
</body>
</html>"""


def _send_alert_email(env: dict, err_detail: str) -> None:
    admin_email = (os.environ.get("ADMIN_EMAIL") or env.get("ADMIN_EMAIL") or "nanthishvaran17@gmail.com").strip()
    ts_ist = datetime.now(IST).strftime("%d %b %Y, %I:%M:%S %p IST")
    subject = f"URGENT: Server Down Emergency Alert [{ts_ist}]"
    html_body = _build_html(err_detail, ts_ist)

    brevo_key = (os.environ.get("BREVO_API_KEY") or env.get("BREVO_API_KEY") or "").strip()
    from_email = (os.environ.get("BREVO_SENDER_EMAIL") or env.get("BREVO_SENDER_EMAIL") or "nanthishvaran0106@gmail.com").strip()
    if brevo_key:
        try:
            payload = json.dumps({
                "sender": {"name": "Nandha LeetCode Watchdog", "email": from_email},
                "to": [{"email": admin_email}],
                "subject": subject,
                "htmlContent": html_body,
            }).encode("utf-8")
            req = urllib.request.Request(
                "https://api.brevo.com/v3/smtp/email",
                data=payload,
                headers={"api-key": brevo_key, "Content-Type": "application/json", "Accept": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=8.0):
                return
        except Exception:
            pass

    smtp_user = (os.environ.get("SMTP_USERNAME") or env.get("SMTP_USERNAME") or "").strip()
    smtp_pass = (os.environ.get("SMTP_PASSWORD") or env.get("SMTP_PASSWORD") or "").replace(" ", "")
    smtp_host = (os.environ.get("SMTP_HOST") or env.get("SMTP_HOST") or "smtp.gmail.com").strip()
    smtp_port = int(os.environ.get("SMTP_PORT") or env.get("SMTP_PORT") or 587)
    if smtp_user and smtp_pass:
        msg = MIMEMultipart("alternative")
        msg["From"] = f"Nandha LeetCode Watchdog <{smtp_user}>"
        msg["To"] = admin_email
        msg["Subject"] = subject
        msg.attach(MIMEText(f"SERVER DOWN ALERT\nTime: {ts_ist}\nError: {err_detail}", "plain", "utf-8"))
        msg.attach(MIMEText(html_body, "html", "utf-8"))
        with smtplib.SMTP(smtp_host, smtp_port, timeout=10) as srv:
            srv.ehlo()
            srv.starttls(context=ssl.create_default_context())
            srv.ehlo()
            srv.login(smtp_user, smtp_pass)
            srv.sendmail(smtp_user, admin_email, msg.as_string())


def main() -> None:
    state = {"down": False, "last_alert_ts": 0.0}
    if os.path.exists(STATE_FILE):
        try:
            with open(STATE_FILE, "r", encoding="utf-8") as fh:
                state.update(json.load(fh))
        except Exception:
            pass

    ok, err = _probe_health()
    now_ts = time.time()
    if ok:
        if state.get("down"):
            state = {"down": False, "last_alert_ts": 0.0}
            with open(STATE_FILE, "w", encoding="utf-8") as fh:
                json.dump(state, fh)
        return

    # Fault-only alert with cooldown
    if (not state.get("down")) or (now_ts - float(state.get("last_alert_ts", 0.0))) >= COOLDOWN_SECONDS:
        env = _load_dotenv(ENV_FILE)
        _send_alert_email(env, err or "Health probe connection refused")
        state = {"down": True, "last_alert_ts": now_ts}
        with open(STATE_FILE, "w", encoding="utf-8") as fh:
            json.dump(state, fh)


if __name__ == "__main__":
    main()
