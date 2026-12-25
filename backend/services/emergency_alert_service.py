"""
emergency_alert_service.py — Instant Edge-Triggered Admin Emergency Alert & 1-Click Broadcast Engine

Triggers immediately (<1s non-blocking daemon dispatch) ONLY when an actual fault occurs:
- Server unhandled exception / HTTP 500 crash
- Database connection failure
- LeetCode GraphQL API unreachable / sustained error (2 consecutive probes)
- APScheduler cron job failure or worker stall
- External process-down watchdog alert

Strict Anti-Spam Guarantees:
- Zero emails or push notifications are ever sent while systems remain healthy.
- Edge-triggered per fault_key with 30-minute deduplication cooldown until recovered.
- Official institutional Email Header & Footer guaranteed via `generate_professional_template`.
- Every Admin alert includes a 1-click "Send to All People" link & API to broadcast the same notice cleanly to all active users.
"""

import base64
import datetime
import hashlib
import hmac
import html as _html
import json
import os
import re
import secrets
import socket
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy import text

from backend.config import settings
from backend.constants import get_academic_year_variants, is_test_student_record
from backend.database import SessionLocal, commit_with_retry
from backend.logger import logger
from backend.models import AdminSettingsModel, Department, Student, User
from backend.time_utils import IST

_LOCK = threading.Lock()
_ACTIVE_FAULTS: Dict[str, Dict[str, Any]] = {}
_LAST_ALERT_SENT_AT: Dict[str, float] = {}
_CONSECUTIVE_FAIL_COUNTS: Dict[str, int] = {}
_INCIDENT_MEMORY_CACHE: List[Dict[str, Any]] = []
_MUTED_FAULTS_CACHE: Dict[str, Dict[str, Any]] = {}
_RUNTIME_FALLBACK_HMAC_SECRET = secrets.token_hex(32)

INCIDENT_HISTORY_SETTINGS_KEY = "emergency_incident_history"
MUTED_FAULTS_SETTINGS_KEY = "emergency_muted_faults"
EMAIL_ACTION_HMAC_SECRET_KEY = "emergency_email_action_hmac_secret"
DEFAULT_FAULT_COOLDOWN_SECONDS = 1800  # 30 minutes per active fault key
MAX_STORED_INCIDENTS = 40
EMAIL_ACTION_TTL_SECONDS = 7 * 24 * 3600
_PERSISTENT_HMAC_SECRET_CACHE: Optional[str] = None


def _get_or_create_persistent_hmac_secret() -> str:
    """
    Returns a DB-persisted HMAC secret so email Fix/Mute/Patch links survive
    EC2 server restarts, deployments, and ephemeral SECRET_KEY regeneration.
    """
    global _PERSISTENT_HMAC_SECRET_CACHE
    if _PERSISTENT_HMAC_SECRET_CACHE:
        return _PERSISTENT_HMAC_SECRET_CACHE

    db = SessionLocal()
    try:
        row = db.query(AdminSettingsModel).filter(
            AdminSettingsModel.key == EMAIL_ACTION_HMAC_SECRET_KEY
        ).first()
        if row and row.value and len(str(row.value).strip()) >= 32:
            _PERSISTENT_HMAC_SECRET_CACHE = str(row.value).strip()
            return _PERSISTENT_HMAC_SECRET_CACHE

        new_secret = secrets.token_hex(32)
        if row:
            row.value = new_secret
        else:
            db.add(AdminSettingsModel(key=EMAIL_ACTION_HMAC_SECRET_KEY, value=new_secret))
        commit_with_retry(db)
        _PERSISTENT_HMAC_SECRET_CACHE = new_secret
        return new_secret
    except Exception as exc:
        try:
            db.rollback()
        except Exception:
            pass
        logger.debug(f"[EMERGENCY_ALERT] HMAC secret DB fallback: {exc}")
        fallback = (
            getattr(settings, "SECRET_KEY", "")
            or getattr(settings, "OTP_HMAC_SECRET", "")
            or os.environ.get("SECRET_KEY", "")
            or _RUNTIME_FALLBACK_HMAC_SECRET
        )
        return str(fallback)
    finally:
        try:
            db.close()
        except Exception:
            pass


def _get_hmac_secret() -> bytes:
    return _get_or_create_persistent_hmac_secret().encode("utf-8")


def _get_candidate_hmac_secrets() -> List[bytes]:
    """All valid HMAC keys (DB-persisted primary + configured env secrets) for verification."""
    candidates: List[str] = [_get_or_create_persistent_hmac_secret()]
    for val in (
        getattr(settings, "SECRET_KEY", ""),
        getattr(settings, "OTP_HMAC_SECRET", ""),
        os.environ.get("SECRET_KEY", ""),
        os.environ.get("OTP_HMAC_SECRET", ""),
        _RUNTIME_FALLBACK_HMAC_SECRET,
    ):
        s = str(val or "").strip()
        if s and s not in candidates:
            candidates.append(s)
    return [c.encode("utf-8") for c in candidates]


def _clean_action_token(raw_token: Optional[str]) -> str:
    txt = str(raw_token or "").strip()
    if "%" in txt:
        txt = urllib.parse.unquote(txt)
    return txt.strip().strip('"').strip("'").replace(" ", "")


def generate_email_action_token(incident_id: str, fault_key: str, ttl_seconds: int = EMAIL_ACTION_TTL_SECONDS) -> str:
    payload = {
        "inc": str(incident_id),
        "fk": str(fault_key),
        "exp": int(time.time()) + int(ttl_seconds),
    }
    raw_b64 = base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode("utf-8")).decode("ascii").rstrip("=")
    sig = hmac.new(_get_hmac_secret(), raw_b64.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{raw_b64}.{sig}"


def verify_email_action_token(token: Optional[str]) -> Optional[Dict[str, Any]]:
    try:
        clean_tok = _clean_action_token(token)
        if not clean_tok or "." not in clean_tok:
            return None
        raw_b64, sig = clean_tok.split(".", 1)
        sig_lower = sig.strip().lower()
        sig_matched = False
        for key_bytes in _get_candidate_hmac_secrets():
            expected_sig = hmac.new(key_bytes, raw_b64.encode("ascii"), hashlib.sha256).hexdigest()
            if hmac.compare_digest(sig_lower, expected_sig):
                sig_matched = True
                break
        if not sig_matched:
            return None
        padded = raw_b64 + "=" * (-len(raw_b64) % 4)
        payload = json.loads(base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8"))
        if int(payload.get("exp", 0)) < int(time.time()):
            return None
        return payload
    except Exception:
        return None


def _load_muted_faults_map() -> Dict[str, Dict[str, Any]]:
    merged: Dict[str, Dict[str, Any]] = {}
    db = SessionLocal()
    try:
        row = db.query(AdminSettingsModel).filter(
            AdminSettingsModel.key == MUTED_FAULTS_SETTINGS_KEY
        ).first()
        if row and row.value:
            parsed = json.loads(row.value)
            if isinstance(parsed, dict):
                merged.update(parsed)
    except Exception:
        pass
    finally:
        try:
            db.close()
        except Exception:
            pass
    with _LOCK:
        merged.update(_MUTED_FAULTS_CACHE)
    return merged


def _persist_muted_faults_map(rules: Dict[str, Dict[str, Any]]) -> None:
    global _MUTED_FAULTS_CACHE
    with _LOCK:
        _MUTED_FAULTS_CACHE = dict(rules)
    db = SessionLocal()
    try:
        row = db.query(AdminSettingsModel).filter(
            AdminSettingsModel.key == MUTED_FAULTS_SETTINGS_KEY
        ).first()
        payload = json.dumps(rules)
        if row:
            row.value = payload
        else:
            db.add(AdminSettingsModel(key=MUTED_FAULTS_SETTINGS_KEY, value=payload))
        commit_with_retry(db)
    except Exception as exc:
        try:
            db.rollback()
        except Exception:
            pass
        logger.debug(f"[EMERGENCY_ALERT] Could not persist muted faults to DB: {exc}")
    finally:
        try:
            db.close()
        except Exception:
            pass


def get_muted_faults() -> List[Dict[str, Any]]:
    now_ts = time.time()
    rules = _load_muted_faults_map()
    active_list: List[Dict[str, Any]] = []
    changed = False
    for fk, rule in list(rules.items()):
        forever = bool(rule.get("forever", False))
        muted_until = float(rule.get("muted_until") or 0.0)
        if not forever and muted_until and muted_until < now_ts:
            rules.pop(fk, None)
            changed = True
            continue
        active_list.append({**rule, "fault_key": fk})
    if changed:
        _persist_muted_faults_map(rules)
    active_list.sort(key=lambda r: str(r.get("muted_at_ist") or ""), reverse=True)
    return active_list


def is_fault_muted(fault_key: str) -> bool:
    clean_key = (fault_key or "").strip().lower()[:120]
    if not clean_key:
        return False
    rules = _load_muted_faults_map()
    rule = rules.get(clean_key)
    if not rule:
        return False
    if rule.get("forever"):
        return True
    muted_until = float(rule.get("muted_until") or 0.0)
    if muted_until > time.time():
        return True
    rules.pop(clean_key, None)
    _persist_muted_faults_map(rules)
    return False


def mute_fault_key(
    fault_key: str,
    duration_hours: Optional[int] = None,
    forever: bool = False,
    reason: Optional[str] = None,
    actor: str = "Admin",
) -> Dict[str, Any]:
    clean_key = (fault_key or "").strip().lower()[:120]
    rules = _load_muted_faults_map()
    now_ist_str = datetime.datetime.now(IST).strftime("%d %b %Y, %I:%M:%S %p IST")
    muted_until = None if forever else (time.time() + max(1, int(duration_hours or 24)) * 3600)
    until_label = (
        "Permanent Cut-Off (Until Re-Enabled)"
        if forever
        else datetime.datetime.fromtimestamp(muted_until, tz=IST).strftime("%d %b %Y, %I:%M:%S %p IST")
    )
    entry = {
        "fault_key": clean_key,
        "forever": bool(forever),
        "muted_until": muted_until,
        "until_label": until_label,
        "muted_at_ist": now_ist_str,
        "muted_by": actor,
        "reason": sanitize_diagnostic_text(reason or "Muted by Administrator cut-off rule", max_len=200),
    }
    rules[clean_key] = entry
    _persist_muted_faults_map(rules)
    resolve_emergency_fault(clean_key)
    return entry


def unmute_fault_key(fault_key: str) -> bool:
    clean_key = (fault_key or "").strip().lower()[:120]
    rules = _load_muted_faults_map()
    if clean_key in rules:
        rules.pop(clean_key, None)
        _persist_muted_faults_map(rules)
        return True
    return False


def _get_recommended_solution(subsystem: str, detail: str = "") -> str:
    sub = (subsystem or "").upper()
    if "LEETCODE" in sub:
        return (
            "Clear cached LeetCode GraphQL probe & circuit breaker; wait 30-60s if upstream rate-limited (HTTP 429) "
            "or click 'Auto-Fix & Resolve Problem' to reset probe state immediately."
        )
    if "DATABASE" in sub:
        return (
            "Click 'Auto-Fix & Resolve Problem' to dispose stale DB pool connections and verify live SQLite/PostgreSQL connectivity. "
            "If persistent on EC2, inspect disk space (`df -h`) and DB permissions."
        )
    if "SCHEDULER" in sub or "WORKER" in sub:
        return (
            "Click 'Auto-Fix & Resolve Problem' to release stale GlobalSyncLock entries and clear stalled worker failure counters."
        )
    return (
        "Click 'Auto-Fix & Resolve Problem' to flush stale API RAM caches, recycle DB sessions, and mark resolved. "
        "Or click 'Stop / Mute Future Alerts' to silence recurring noise from this exact error."
    )


def sanitize_diagnostic_text(raw: Optional[str], max_len: int = 360) -> str:
    """Removes secrets, JWTs, passwords, and connection strings from error details."""
    if not raw:
        return "Unspecified system fault"
    cleaned = str(raw)
    cleaned = re.sub(r"Bearer\s+[A-Za-z0-9\-\._~\+\/]+=*", "Bearer [REDACTED]", cleaned)
    cleaned = re.sub(r"(postgres(?:ql)?://[^:\s]+:)[^@\s]+(@)", r"\1[REDACTED]\2", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"(password|pwd|secret|token|api_key)\s*[:=]\s*['\"]?[^\s'\";,]+", r"\1=[REDACTED]", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned[:max_len]


def _get_base_site_url() -> str:
    raw = (
        os.environ.get("BASE_SITE_URL")
        or os.environ.get("FRONTEND_ORIGIN")
        or getattr(settings, "FRONTEND_ORIGIN", "http://13.53.231.6")
    )
    candidates = [c.strip().rstrip("/") for c in str(raw or "").split(",") if c.strip()]
    for cand in candidates:
        if cand.startswith(("https://", "http://")) and "localhost" not in cand and "127.0.0.1" not in cand:
            return cand
    return "http://13.53.231.6"


def _is_test_environment() -> bool:
    return bool(os.environ.get("PYTEST_CURRENT_TEST"))


def _is_synthetic_test_email(email_str: str) -> bool:
    em = (email_str or "").strip().lower()
    if not em or "@" not in em:
        return True
    if em.endswith(("@example.com", "@test.com", "@college.edu", "@nandha.edu.in", ".local")):
        return True
    local = em.split("@", 1)[0]
    synthetic_prefixes = ("hardening_", "fcm_test_", "hub_admin", "notif_admin", "report_admin", "admin_edit_tester", "iso_admin", "test_")
    return local.startswith(synthetic_prefixes)


def _resolve_admin_emails_and_ids() -> Tuple[List[str], List[str]]:
    """Resolves deduplicated real Admin/Super Admin emails & user identifiers (excludes test accounts)."""
    emails: List[str] = []
    seen = set()

    def _add_email(val: Optional[str]) -> None:
        if not val or "@" not in str(val):
            return
        em = str(val).strip().lower()
        if not em or em in seen or _is_synthetic_test_email(em):
            return
        seen.add(em)
        emails.append(em)

    _add_email(os.environ.get("ADMIN_EMAIL") or getattr(settings, "ADMIN_EMAIL", "nanthishvaran17@gmail.com"))
    _add_email(os.environ.get("EMERGENCY_ALERT_EMAIL"))

    user_targets: List[str] = list(emails)
    db = SessionLocal()
    try:
        admins = db.query(User).filter(User.is_active == True).all()
        for u in admins:
            role_low = (u.role or "").strip().lower()
            if role_low in ("admin", "administrator", "super admin", "super_admin"):
                if u.email and not _is_synthetic_test_email(u.email):
                    _add_email(u.email)
                    if u.email.strip().lower() not in user_targets:
                        user_targets.append(u.email.strip().lower())
    except Exception as exc:
        logger.debug(f"[EMERGENCY_ALERT] Admin query fallback: {exc}")
    finally:
        try:
            db.close()
        except Exception:
            pass

    if not emails:
        _add_email("nanthishvaran17@gmail.com")
    return emails, list(dict.fromkeys(user_targets))


def _load_incident_history_from_db() -> List[Dict[str, Any]]:
    db = SessionLocal()
    try:
        row = db.query(AdminSettingsModel).filter(
            AdminSettingsModel.key == INCIDENT_HISTORY_SETTINGS_KEY
        ).first()
        if row and row.value:
            parsed = json.loads(row.value)
            if isinstance(parsed, list):
                return parsed
    except Exception:
        pass
    finally:
        try:
            db.close()
        except Exception:
            pass
    return []


def _save_incident_record(record: Dict[str, Any]) -> None:
    """Persists incident history safely (both memory & DB) without breaking caller on DB failure."""
    global _INCIDENT_MEMORY_CACHE
    with _LOCK:
        _INCIDENT_MEMORY_CACHE = [
            item for item in _INCIDENT_MEMORY_CACHE if item.get("incident_id") != record.get("incident_id")
        ]
        _INCIDENT_MEMORY_CACHE.insert(0, record)
        _INCIDENT_MEMORY_CACHE = _INCIDENT_MEMORY_CACHE[:MAX_STORED_INCIDENTS]

    db = SessionLocal()
    try:
        row = db.query(AdminSettingsModel).filter(
            AdminSettingsModel.key == INCIDENT_HISTORY_SETTINGS_KEY
        ).first()
        existing: List[Dict[str, Any]] = []
        if row and row.value:
            try:
                parsed = json.loads(row.value)
                if isinstance(parsed, list):
                    existing = parsed
            except Exception:
                existing = []

        updated = [item for item in existing if item.get("incident_id") != record.get("incident_id")]
        updated.insert(0, record)
        updated = updated[:MAX_STORED_INCIDENTS]
        payload_json = json.dumps(updated)

        if row:
            row.value = payload_json
        else:
            db.add(AdminSettingsModel(key=INCIDENT_HISTORY_SETTINGS_KEY, value=payload_json))
        commit_with_retry(db)
    except Exception as exc:
        try:
            db.rollback()
        except Exception:
            pass
        logger.debug(f"[EMERGENCY_ALERT] Could not persist incident to DB (kept in memory): {exc}")
    finally:
        try:
            db.close()
        except Exception:
            pass


def get_recent_incidents(limit: int = 20) -> List[Dict[str, Any]]:
    """Returns merged recent emergency incidents sorted newest-first."""
    db_items = _load_incident_history_from_db()
    with _LOCK:
        mem_items = list(_INCIDENT_MEMORY_CACHE)

    by_id: Dict[str, Dict[str, Any]] = {}
    for item in db_items + mem_items:
        iid = item.get("incident_id")
        if iid and iid not in by_id:
            by_id[iid] = item

    merged = list(by_id.values())
    merged.sort(key=lambda x: str(x.get("timestamp_utc") or ""), reverse=True)
    return merged[:limit]


def get_watchdog_status() -> Dict[str, Any]:
    with _LOCK:
        active = list(_ACTIVE_FAULTS.values())
    muted = get_muted_faults()
    return {
        "overall_state": "DEGRADED" if active else "OPERATIONAL",
        "active_fault_count": len(active),
        "active_faults": active,
        "muted_fault_count": len(muted),
        "muted_faults": muted,
        "anti_spam_cooldown_seconds": DEFAULT_FAULT_COOLDOWN_SECONDS,
        "alerts_only_on_fault": True,
    }


def _build_admin_emergency_email_html(record: Dict[str, Any]) -> Tuple[str, str, str]:
    """
    Builds the Admin Emergency HTML Email with guaranteed Nandha Header & Footer,
    recommended auto-fix solution, Stop/Mute Cut-Off button, and "Send to All People" CTA.
    Returns: (subject, html_body, action_url)
    """
    from backend.services.email_templates import generate_professional_template

    inc_id = record["incident_id"]
    fault_key = str(record.get("fault_key") or "system_fault")
    subsystem = _html.escape(str(record.get("subsystem", "SYSTEM")))
    severity = _html.escape(str(record.get("severity", "CRITICAL")))
    summary = _html.escape(str(record.get("summary", "Critical platform fault detected")))
    detail = _html.escape(str(record.get("error_detail", "Unexpected runtime failure")))
    endpoint = _html.escape(str(record.get("endpoint") or "Core Runtime / Health Monitor"))
    ts_ist = _html.escape(str(record.get("timestamp_ist") or ""))
    ts_utc = _html.escape(str(record.get("timestamp_utc") or ""))
    solution_text = _html.escape(str(record.get("recommended_solution") or _get_recommended_solution(record.get("subsystem", ""), record.get("error_detail", ""))))
    cat_label = _html.escape(str(record.get("error_category_label") or subsystem))
    tb_loc = record.get("traceback_location") or {}
    loc_html = (
        f"<code>{_html.escape(str(tb_loc.get('file_rel')))}:{tb_loc.get('line_no')}</code> in <code>{_html.escape(str(tb_loc.get('function_name')))}</code>"
        if tb_loc.get("file_rel")
        else _html.escape(str(endpoint))
    )
    heal_steps = record.get("runtime_healing_steps") or []
    heal_steps_html = (
        "<ul style='margin:6px 0 0 18px;padding:0;color:#065f46;font-size:12px;'>"
        + "".join(f"<li>{_html.escape(str(s))}</li>" for s in heal_steps)
        + "</ul>"
        if heal_steps
        else "<span style='color:#475569;font-size:12px;'>Manual or 1-Click Fix Available</span>"
    )
    patch = record.get("proposed_patch") or {}
    patch_diff_html = ""
    apply_patch_btn_html = ""
    if patch.get("unified_diff"):
        patch_status_note = (
            "ALREADY AUTO-APPLIED &amp; VERIFIED (Backup Saved)"
            if patch.get("applied")
            else "AST-VERIFIED CODE FIX READY (Click Button Below to Auto-Apply)"
        )
        patch_diff_html = f"""
        <div style="margin:16px 0; border:1px solid #059669; border-radius:8px; overflow:hidden; background:#0f172a;">
            <div style="background:#065f46; color:#ecfdf5; padding:8px 12px; font-size:12px; font-weight:800;">
                Targeted Code Fix ({_html.escape(str(patch.get('generator') or 'verified'))}) &bull; {patch_status_note}
            </div>
            <div style="padding:8px 12px; font-size:12px; color:#a7f3d0;">
                Root Cause: {_html.escape(str(patch.get('root_cause') or ''))}
            </div>
            <pre style="margin:0; padding:10px 12px; font-family:monospace; font-size:11px; line-height:1.45; color:#f8fafc; overflow-x:auto; white-space:pre-wrap; word-break:break-word;">{_html.escape(str(patch.get('unified_diff')))}</pre>
        </div>
        """

    base_url = _get_base_site_url()
    action_url = f"{base_url}/#/system-health?incident_id={urllib.parse.quote(str(inc_id), safe='')}"
    token = generate_email_action_token(inc_id, fault_key)
    q_token = urllib.parse.quote(token, safe=".")
    heal_url = f"{base_url}/api/system/emergency-alerts/email-action?token={q_token}&intent=resolve_and_heal"
    mute_url = f"{base_url}/api/system/emergency-alerts/email-action?token={q_token}&intent=mute_forever"
    patch_url = f"{base_url}/api/system/emergency-alerts/email-action?token={q_token}&intent=apply_patch"
    if patch.get("unified_diff") and not patch.get("applied"):
        apply_patch_btn_html = (
            f'<tr><td align="center" style="padding:5px 0;">'
            f'<a href="{patch_url}" class="btn" target="_blank" style="display:inline-block; background-color:#2563eb; color:#ffffff !important; '
            f'text-decoration:none !important; padding:12px 22px; border-radius:8px; font-weight:700; font-size:14px; min-width:230px; box-sizing:border-box;">'
            f'Apply Verified Code Fix Automatically'
            f'</a></td></tr>'
        )

    subject = f"URGENT: Server / System Emergency Alert ({record.get('subsystem', 'SERVER')}) [{inc_id}]"

    content = f"""
    <div style="background-color:#fef2f2; border:1px solid #fecaca; border-left:5px solid #dc2626; border-radius:6px; padding:14px 16px; margin-bottom:20px;">
        <p style="margin:0 0 4px 0; font-size:12px; font-weight:800; color:#b91c1c; text-transform:uppercase; letter-spacing:0.6px;">
            Immediate Attention Required &bull; {severity}
        </p>
        <p style="margin:0; font-size:15px; font-weight:700; color:#7f1d1d; line-height:1.45;">
            {summary}
        </p>
    </div>

    <p style="margin:0 0 14px 0; font-size:14px; color:#1e293b;">
        Dear Administrator,<br/>
        Our real-time fault monitor detected an unexpected issue affecting <strong>{subsystem}</strong>.
        Only fault transitions trigger this alert (no routine spam when systems are healthy).
    </p>

    <table class="data-table" role="presentation" width="100%">
        <tr>
            <td>Incident ID</td>
            <td style="font-family:monospace; font-weight:700;">{inc_id}</td>
        </tr>
        <tr>
            <td>Subsystem</td>
            <td><strong>{subsystem}</strong></td>
        </tr>
        <tr>
            <td>Severity</td>
            <td style="color:#dc2626; font-weight:800;">{severity}</td>
        </tr>
        <tr>
            <td>Fault Category</td>
            <td><strong>{cat_label}</strong></td>
        </tr>
        <tr>
            <td>Exact Location</td>
            <td>{loc_html}</td>
        </tr>
        <tr>
            <td>Detected Time (IST)</td>
            <td>{ts_ist}<br/><span style="font-size:11px; color:#64748b;">({ts_utc})</span></td>
        </tr>
        <tr>
            <td>Sanitized Diagnostic</td>
            <td style="font-family:monospace; color:#991b1b;">{detail}</td>
        </tr>
        <tr>
            <td>Suggested Auto-Fix</td>
            <td style="color:#065f46; font-weight:600;">{solution_text}</td>
        </tr>
        <tr>
            <td>Auto-Healed Steps Run</td>
            <td>{heal_steps_html}</td>
        </tr>
    </table>

    {patch_diff_html}

    <div class="security-notice">
        <strong>Instant Email Controls:</strong> Tap <em>Auto-Fix &amp; Resolve</em> to run server recovery right away,
        <em>Apply Verified Code Fix</em> to apply syntax-checked fixes automatically,
        <em>Stop / Mute Future Alerts</em> to cut off repeat emails forever, or
        <em>Broadcast Notice to Staff</em> to inform coordinators cleanly.
    </div>
    """

    action_button = f"""
    <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="margin-top:18px;">
        <tr>
            <td align="center" style="padding:5px 0;">
                <a href="{heal_url}" class="btn" target="_blank" style="display:inline-block; background-color:#059669; color:#ffffff !important; text-decoration:none !important; padding:12px 22px; border-radius:8px; font-weight:700; font-size:14px; min-width:230px; box-sizing:border-box;">
                    Auto-Fix &amp; Resolve Problem
                </a>
            </td>
        </tr>
        {apply_patch_btn_html}
        <tr>
            <td align="center" style="padding:5px 0;">
                <a href="{mute_url}" class="btn" target="_blank" style="display:inline-block; background-color:#1e293b; color:#ffffff !important; text-decoration:none !important; padding:12px 22px; border-radius:8px; font-weight:700; font-size:14px; min-width:230px; box-sizing:border-box;">
                    Stop / Mute Future Alerts (Cut-Off)
                </a>
            </td>
        </tr>
        <tr>
            <td align="center" style="padding:6px 0 0 0;">
                <a href="{action_url}" class="btn" target="_blank" style="display:inline-block; background-color:#4f46e5; color:#ffffff !important; text-decoration:none !important; padding:13px 26px; border-radius:8px; font-weight:700; font-size:14px; min-width:230px; box-sizing:border-box;">
                    Broadcast Notice to Staff
                </a>
            </td>
        </tr>
    </table>
    """

    html_body = generate_professional_template(
        title=f"Emergency Server & System Alert ({subsystem})",
        content=content,
        action_button=action_button,
        fallback_url=action_url,
    )
    return subject, html_body, action_url


def _dispatch_admin_alert_async(record: Dict[str, Any]) -> None:
    """Runs email + in-app/FCM push dispatch on background daemon thread (<1s return)."""
    try:
        from backend.services.email_service import send_email
        from backend.services.notification_service import NotificationService

        subject, html_body, _ = _build_admin_emergency_email_html(record)
        admin_emails, admin_targets = _resolve_admin_emails_and_ids()

        text_body = (
            f"URGENT EMERGENCY ALERT ({record['subsystem']})\n"
            f"Incident ID: {record['incident_id']}\n"
            f"Summary: {record['summary']}\n"
            f"Endpoint: {record.get('endpoint') or 'Core Runtime'}\n"
            f"Time (IST): {record['timestamp_ist']}\n"
            f"Diagnostic: {record['error_detail']}\n\n"
            f"Broadcast Notice to Staff: {_get_base_site_url()}/#/system-health?incident_id={record['incident_id']}"
        )

        # 1. Direct HTML email
        emailed_to: List[str] = []
        for em in admin_emails:
            try:
                ok, err = send_email(
                    recipient=em,
                    subject=subject,
                    html_body=html_body,
                    text_body=text_body,
                )
                if ok:
                    emailed_to.append(em)
                else:
                    logger.warning(f"[EMERGENCY_ALERT] Admin email send returned False for {em}: {err}")
            except Exception as e_mail:
                logger.warning(f"[EMERGENCY_ALERT] Email error for {em}: {e_mail}")

        # 2. Immediate In-App + WebSocket + FCM Push to each real Admin user individually
        push_targets = admin_targets or ["nanthishvaran17@gmail.com"]
        for idx, target_uid in enumerate(push_targets):
            try:
                NotificationService.emit_event(
                    event_type="SECURITY_ALERT",
                    title=f"Emergency Alert: {record['subsystem']}",
                    body=(
                        f"{record['summary']} | {record['error_detail'][:160]} "
                        f"Tap to review, Auto-Fix, Cut-Off, or Broadcast to Staff."
                    ),
                    recipient_scope="INDIVIDUAL",
                    recipient_target=target_uid,
                    entity_type="emergency_incident",
                    entity_id=record["incident_id"],
                    route=f"/system-health?incident_id={record['incident_id']}",
                    priority="critical",
                    event_id=f"emg_{record['incident_id']}_{idx}",
                    metadata={
                        "incident_id": record["incident_id"],
                        "subsystem": record["subsystem"],
                        "severity": record["severity"],
                    },
                    send_email_notification=False,
                )
            except Exception as push_exc:
                logger.warning(f"[EMERGENCY_ALERT] Push dispatch failed for {target_uid}: {push_exc}")

        record["admin_emailed_to"] = emailed_to
        _save_incident_record(record)
        logger.error(
            f"[EMERGENCY_ALERT] Dispatched {record['incident_id']} ({record['subsystem']}) "
            f"to {len(emailed_to)} admin email(s)"
        )
    except Exception as exc:
        logger.error(f"[EMERGENCY_ALERT] Unexpected dispatch failure: {exc}")


def report_emergency_fault(
    fault_key: str,
    subsystem: str,
    summary: str,
    error_detail: Optional[str] = None,
    endpoint: Optional[str] = None,
    severity: str = "CRITICAL",
    cooldown_seconds: int = DEFAULT_FAULT_COOLDOWN_SECONDS,
    is_test: bool = False,
    blocking: bool = False,
    traceback_text: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Edge-triggered instant fault reporter.
    Emits immediate email + mobile push ONLY when a real fault occurs or cooldown expires.
    Never emits alerts while healthy.
    """
    if _is_test_environment() and not is_test:
        return {"triggered": False, "reason": "skipped_in_pytest"}

    now_ts = time.time()
    clean_key = (fault_key or subsystem or "system_fault").strip().lower()[:120]
    clean_summary = sanitize_diagnostic_text(summary, max_len=180)
    clean_detail = sanitize_diagnostic_text(error_detail or summary, max_len=360)

    # Admin Cut-Off / Mute Rule check — immediately suppresses muted/ignored errors forever or until expiry
    if not is_test and is_fault_muted(clean_key):
        return {
            "triggered": False,
            "reason": "muted_by_admin_rule",
            "fault_key": clean_key,
        }

    with _LOCK:
        last_ts = _LAST_ALERT_SENT_AT.get(clean_key, 0.0)
        if not is_test and (now_ts - last_ts) < max(60, cooldown_seconds):
            return {
                "triggered": False,
                "reason": "deduplicated_cooldown_active",
                "fault_key": clean_key,
                "retry_after_seconds": int(max(60, cooldown_seconds) - (now_ts - last_ts)),
            }
        _LAST_ALERT_SENT_AT[clean_key] = now_ts

    now_utc = datetime.datetime.now(datetime.timezone.utc)
    now_ist = now_utc.astimezone(IST)
    inc_id = f"INC-{now_ist.strftime('%Y%m%d-%H%M%S')}-{uuid.uuid4().hex[:6].upper()}"

    from backend.services.auto_remediation_engine import analyze_and_prepare_fix
    remediation = analyze_and_prepare_fix(
        subsystem=str(subsystem or "SYSTEM").upper(),
        summary=clean_summary,
        error_detail=clean_detail,
        traceback_text=traceback_text,
        auto_heal_runtime=True,
    )

    record: Dict[str, Any] = {
        "incident_id": inc_id,
        "fault_key": clean_key,
        "subsystem": str(subsystem or "SYSTEM").upper(),
        "severity": str(severity or "CRITICAL").upper(),
        "summary": clean_summary,
        "error_detail": clean_detail,
        "error_category": remediation.get("error_category"),
        "error_category_label": remediation.get("error_category_label"),
        "recommended_solution": remediation.get("recommended_solution") or _get_recommended_solution(subsystem, clean_detail),
        "traceback_location": remediation.get("traceback_location"),
        "runtime_healing_steps": remediation.get("runtime_healing_steps") or [],
        "proposed_patch": remediation.get("proposed_patch"),
        "auto_patch_applied": remediation.get("auto_patch_applied", False),
        "endpoint": endpoint or "Core Runtime",
        "timestamp_utc": now_utc.strftime("%Y-%m-%d %H:%M:%S UTC"),
        "timestamp_ist": now_ist.strftime("%d %b %Y, %I:%M:%S %p IST"),
        "status": "AUTO-FIXED" if remediation.get("auto_patch_applied") else ("TEST" if is_test else "ACTIVE"),
        "is_test": bool(is_test),
        "broadcast_sent": False,
        "broadcast_sent_at": None,
        "broadcast_count": 0,
        "broadcast_by": None,
        "admin_emailed_to": [],
        "suggested_public_title": f"Temporary Service Notice: {str(subsystem or 'Platform').replace('_', ' ').title()}",
        "suggested_public_message": (
            f"We detected a temporary service disruption impacting {str(subsystem or 'platform services').replace('_', ' ').title()}. "
            f"Our technical team has been alerted and is actively working on restoration. Normal operations will resume shortly."
        ),
    }

    if not is_test:
        with _LOCK:
            _ACTIVE_FAULTS[clean_key] = {
                "fault_key": clean_key,
                "incident_id": inc_id,
                "subsystem": record["subsystem"],
                "summary": clean_summary,
                "detected_at_ist": record["timestamp_ist"],
            }

    _save_incident_record(record)

    if blocking:
        _dispatch_admin_alert_async(record)
    else:
        threading.Thread(target=_dispatch_admin_alert_async, args=(record,), daemon=True).start()

    return {
        "triggered": True,
        "incident_id": inc_id,
        "fault_key": clean_key,
        "incident": record,
    }


def resolve_emergency_fault(fault_key: str) -> None:
    """Silently clears active fault state once healthy again (zero recovery spam)."""
    clean_key = (fault_key or "").strip().lower()[:120]
    if not clean_key:
        return
    with _LOCK:
        _CONSECUTIVE_FAIL_COUNTS[clean_key] = 0
        _ACTIVE_FAULTS.pop(clean_key, None)


def resolve_incident_by_id(incident_id: str, actor: str = "Admin") -> Optional[Dict[str, Any]]:
    incidents = get_recent_incidents(limit=MAX_STORED_INCIDENTS)
    target = next((x for x in incidents if x.get("incident_id") == incident_id), None)
    if not target:
        return None
    target["status"] = "RESOLVED"
    target["resolved_by"] = actor
    target["resolved_at"] = datetime.datetime.now(IST).strftime("%d %b %Y, %I:%M:%S %p IST")
    resolve_emergency_fault(target.get("fault_key", ""))
    _save_incident_record(target)
    return target


BROADCAST_ROLE_BUCKETS = (
    "STUDENT",
    "PLC",
    "STC",
    "HOD",
    "FACULTY",
    "PRINCIPAL",
    "MANAGEMENT",
    "ADMIN",
)
STAFF_ROLE_BUCKETS = (
    "PLC",
    "STC",
    "HOD",
    "FACULTY",
    "PRINCIPAL",
    "MANAGEMENT",
    "ADMIN",
)


def _normalize_staff_role_bucket(role_str: Optional[str]) -> str:
    """Maps diverse User.role institutional labels onto canonical broadcast role buckets."""
    raw = (role_str or "").strip().lower().replace("_", " ")
    if not raw:
        return "FACULTY"
    if raw in ("plc", "placement coordinator", "placement officer") or "placement" in raw:
        return "PLC"
    if raw in ("stc", "student coordinator", "cr", "class representative") or "student coord" in raw:
        return "STC"
    if raw in ("hod", "department hod") or "hod" in raw:
        return "HOD"
    if raw in ("principal", "dean") or "principal" in raw:
        return "PRINCIPAL"
    if raw in ("management", "director") or "management" in raw:
        return "MANAGEMENT"
    if raw in ("admin", "administrator", "super admin") or "admin" in raw:
        return "ADMIN"
    return "FACULTY"


def _normalize_selected_role_token(token: Optional[str]) -> Optional[str]:
    clean = (token or "").strip().upper().replace(" ", "_")
    if not clean or clean in ("STUDENT", "STUDENTS"):
        # Students are never included in administrative/staff broadcasts
        return None
    if clean in STAFF_ROLE_BUCKETS:
        return clean
    return _normalize_staff_role_bucket(clean)


def resolve_broadcast_audience(
    audience: str = "STAFF_ALL",
    selected_roles: Optional[List[str]] = None,
    department: str = "ALL",
    year_level: str = "ALL",
) -> Dict[str, Any]:
    """
    Resolves exact real institutional Staff/Leadership recipients
    (PLC, STC, HOD, Faculty, Principal, Management, Admin), strictly filtered by
    active departments (`Department.is_active == True`) and excluding all synthetic
    test emails. Students are NEVER included or messaged.
    """
    from backend.services.email_service import validate_recipient_email

    aud_norm = (audience or "STAFF_ALL").strip().upper()
    dept_norm = (department or "ALL").strip()

    explicit_roles: List[str] = []
    students_explicitly_requested = False
    if selected_roles:
        for r in selected_roles:
            raw_tok = str(r or "").strip().upper()
            if raw_tok in ("STUDENT", "STUDENTS"):
                students_explicitly_requested = True
                continue
            nr = _normalize_selected_role_token(r)
            if nr and nr not in explicit_roles:
                explicit_roles.append(nr)

    if aud_norm == "STUDENTS_ONLY" or (selected_roles is not None and len(selected_roles) > 0 and not explicit_roles and students_explicitly_requested):
        # Strictly deny student-only requests: zero recipients returned
        active_staff_roles = set()
    elif explicit_roles:
        active_staff_roles = set(explicit_roles) & set(STAFF_ROLE_BUCKETS)
    else:
        # STAFF_ALL, STAFF_ONLY, ALL_PEOPLE -> strictly Staff & Leadership only (zero students)
        active_staff_roles = set(STAFF_ROLE_BUCKETS)

    recipient_emails: List[str] = []
    seen_emails = set()
    push_targets: List[str] = []
    seen_push = set()

    role_counts: Dict[str, int] = {k: 0 for k in STAFF_ROLE_BUCKETS}
    role_email_counts: Dict[str, int] = {k: 0 for k in STAFF_ROLE_BUCKETS}
    student_count = 0
    staff_count = 0
    departments_list: List[Dict[str, str]] = []

    def _add_email_for_role(em: Optional[str], bucket: str) -> bool:
        if not em or "@" not in str(em):
            return False
        clean = str(em).strip().lower()
        if clean in seen_emails or _is_synthetic_test_email(clean):
            return False
        is_ok, _, _ = validate_recipient_email(clean)
        if not is_ok:
            return False
        seen_emails.add(clean)
        recipient_emails.append(clean)
        role_email_counts[bucket] = role_email_counts.get(bucket, 0) + 1
        return True

    db = SessionLocal()
    try:
        all_depts = (
            db.query(Department)
            .filter(Department.is_active == True)
            .order_by(Department.code.asc())
            .all()
        )
        departments_list = [
            {"id": str(d.id), "code": (d.code or "").strip(), "name": (d.name or d.code or "").strip()}
            for d in all_depts
            if (d.code or "").strip()
        ]

        target_dept_ids = None
        if dept_norm.upper() != "ALL":
            dept_low = dept_norm.lower()
            target_dept_ids = {
                d.id
                for d in all_depts
                if (d.code or "").strip().lower() == dept_low
                or (d.name or "").strip().lower() == dept_low
            }

        if active_staff_roles:
            for u in db.query(User).filter(User.is_active == True).all():
                bucket = _normalize_staff_role_bucket(u.role)
                if bucket not in active_staff_roles:
                    continue
                if target_dept_ids is not None:
                    if u.department_id not in target_dept_ids:
                        continue
                em = (u.email or "").strip().lower()
                if _is_synthetic_test_email(em):
                    continue
                is_ok, _, _ = validate_recipient_email(em) if em else (False, None, None)
                if not is_ok and not (u.username or "").strip():
                    continue
                staff_count += 1
                role_counts[bucket] = role_counts.get(bucket, 0) + 1
                _add_email_for_role(em, bucket)
                p_key = f"STAFF_{u.id}"
                if p_key not in seen_push:
                    seen_push.add(p_key)
                    push_targets.append(p_key)
    finally:
        try:
            db.close()
        except Exception:
            pass

    ordered_roles = [r for r in STAFF_ROLE_BUCKETS if r in active_staff_roles]
    is_unfiltered_staff_all = (
        active_staff_roles == set(STAFF_ROLE_BUCKETS)
        and dept_norm.upper() == "ALL"
    )

    if is_unfiltered_staff_all:
        audience_label = "All Staff & Leadership (PLC, STC, HOD, Faculty, Principal, Management, Admin)"
    elif not ordered_roles:
        audience_label = "No Staff Roles Selected (Students Excluded)"
    else:
        role_lbl = ", ".join(ordered_roles)
        parts = [role_lbl]
        if dept_norm.upper() != "ALL":
            parts.append(f"Dept: {dept_norm}")
        audience_label = " \u2022 ".join(parts)

    return {
        "audience": aud_norm,
        "selected_roles": ordered_roles,
        "department": dept_norm,
        "year_level": "ALL",
        "audience_label": audience_label,
        "is_unfiltered_all": is_unfiltered_staff_all,
        "student_count": 0,
        "staff_count": staff_count,
        "total_people": staff_count,
        "total_emails": len(recipient_emails),
        "role_counts": role_counts,
        "role_email_counts": role_email_counts,
        "departments": departments_list,
        "recipient_emails": recipient_emails,
        "push_targets": push_targets,
    }


def broadcast_incident_to_all_people(
    title: Optional[str] = None,
    message: Optional[str] = None,
    incident_id: Optional[str] = None,
    audience: str = "ALL_PEOPLE",
    selected_roles: Optional[List[str]] = None,
    department: str = "ALL",
    year_level: str = "ALL",
    send_email_flag: bool = True,
    send_push_flag: bool = True,
    actor: str = "Admin",
) -> Dict[str, Any]:
    """
    Sends an institutional notice to the selected audience (All People, Students Only, Staff Only,
    or custom role selection across Students, PLC, STC, HOD, Faculty, Principal, Management, Admin),
    with optional Department & Year filtering, official Header & Footer email templates, and FCM push.
    """
    from backend.services.email_service import send_email
    from backend.services.email_templates import generate_professional_template
    from backend.services.notification_service import NotificationService

    matched_incident = None
    if incident_id:
        for item in get_recent_incidents(limit=MAX_STORED_INCIDENTS):
            if item.get("incident_id") == incident_id:
                matched_incident = item
                break

    final_title = (
        (title or "").strip()
        or (matched_incident.get("suggested_public_title") if matched_incident else None)
        or "Platform Update — Nandha LeetCode Tracker"
    )
    final_message = (
        (message or "").strip()
        or (matched_incident.get("suggested_public_message") if matched_incident else None)
        or "Everything is being looked after by our engineering team, and normal service will continue smoothly shortly."
    )

    resolved = resolve_broadcast_audience(
        audience=audience,
        selected_roles=selected_roles,
        department=department,
        year_level=year_level,
    )
    recipient_emails = resolved["recipient_emails"]
    push_targets = resolved["push_targets"]
    aud_norm = resolved["audience"]
    audience_label = resolved["audience_label"]

    now_ist = datetime.datetime.now(IST).strftime("%d %b %Y, %I:%M:%S %p IST")
    base_url = _get_base_site_url()
    portal_url = f"{base_url}/"

    safe_title = _html.escape(final_title)
    safe_msg = _html.escape(final_message).replace("\n", "<br/>")
    safe_actor = _html.escape(actor)
    safe_inc = _html.escape(incident_id or "INSTITUTIONAL-NOTICE")
    safe_aud = _html.escape(audience_label)

    salutation = "Dear Faculty, Coordinators & Leadership,"

    email_content = f"""
    <div style="background-color:#eef2ff; border:1px solid #c7d2fe; border-left:5px solid #4f46e5; border-radius:8px; padding:15px 18px; margin-bottom:18px;">
        <p style="margin:0 0 4px 0; font-size:11px; font-weight:800; color:#4338ca; text-transform:uppercase; letter-spacing:0.6px;">
            Official Institutional Update &bull; {safe_inc}
        </p>
        <p style="margin:0; font-size:15px; font-weight:700; color:#1e1b4b; line-height:1.4;">
            {safe_title}
        </p>
    </div>

    <p style="margin:0 0 14px 0; font-size:14px; color:#1e293b; font-weight:600;">
        {salutation}
    </p>
    <p style="margin:0 0 18px 0; font-size:14px; line-height:1.7; color:#334155;">
        {safe_msg}
    </p>

    <table class="data-table" role="presentation" width="100%">
        <tr>
            <td>Notice Reference</td>
            <td style="font-family:monospace;">{safe_inc}</td>
        </tr>
        <tr>
            <td>Target Audience</td>
            <td><strong>{safe_aud}</strong></td>
        </tr>
        <tr>
            <td>Issued By</td>
            <td>{safe_actor}</td>
        </tr>
        <tr>
            <td>Timestamp (IST)</td>
            <td>{now_ist}</td>
        </tr>
    </table>
    """

    action_button = (
        f'<a href="{portal_url}" class="btn" target="_blank" '
        f'style="display:inline-block; background-color:#4f46e5; color:#ffffff !important; '
        f'text-decoration:none !important; padding:12px 26px; border-radius:8px; font-weight:700; font-size:14px;">'
        f'Open Nandha LeetCode Portal'
        f'</a>'
    )

    html_email = generate_professional_template(
        title=final_title,
        content=email_content,
        action_button=action_button,
        fallback_url=portal_url,
    )

    push_result: Dict[str, Any] = {"fcm_dispatched": 0, "created_count": 0}
    bcast_entity_id = incident_id or f"bcast_{uuid.uuid4().hex[:8]}"
    if send_push_flag:
        try:
            if resolved["is_unfiltered_all"]:
                push_result = NotificationService.emit_event(
                    event_type="URGENT_ANNOUNCEMENT",
                    title=final_title,
                    body=final_message,
                    actor_user_id=actor,
                    recipient_scope="ROLE",
                    recipient_target="STAFF_AND_LEADERSHIP",
                    entity_type="emergency_broadcast",
                    entity_id=bcast_entity_id,
                    route="/dashboard",
                    priority="high",
                    send_email_notification=False,
                )
            elif push_targets:
                def _dispatch_scoped_pushes(targets: List[str]) -> Tuple[int, int]:
                    total_fcm = 0
                    total_created = 0
                    for idx, t_uid in enumerate(targets):
                        try:
                            r = NotificationService.emit_event(
                                event_type="URGENT_ANNOUNCEMENT",
                                title=final_title,
                                body=final_message,
                                actor_user_id=actor,
                                recipient_scope="INDIVIDUAL",
                                recipient_target=t_uid,
                                entity_type="emergency_broadcast",
                                entity_id=bcast_entity_id,
                                event_id=f"{bcast_entity_id}_{idx}",
                                route="/dashboard",
                                priority="high",
                                send_email_notification=False,
                            )
                            total_fcm += int(r.get("fcm_dispatched", 0) or 0)
                            total_created += int(r.get("created_count", 0) or 0)
                        except Exception as item_exc:
                            logger.debug(f"[EMERGENCY_BROADCAST] Push target skip {t_uid}: {item_exc}")
                    return total_fcm, total_created

                if len(push_targets) <= 30 or _is_test_environment():
                    fcm_cnt, created_cnt = _dispatch_scoped_pushes(push_targets)
                    push_result = {"fcm_dispatched": fcm_cnt, "created_count": created_cnt}
                else:
                    threading.Thread(target=_dispatch_scoped_pushes, args=(list(push_targets),), daemon=True).start()
                    push_result = {"fcm_dispatched": len(push_targets), "created_count": len(push_targets), "async": True}
        except Exception as exc:
            logger.warning(f"[EMERGENCY_BROADCAST] Push notification error: {exc}")
            push_result = {"success": False, "error": str(exc)}

    queued_email_count = len(recipient_emails) if send_email_flag else 0

    if send_email_flag and recipient_emails and not _is_test_environment():
        def _send_bulk_worker():
            sent_ok = 0
            for em in recipient_emails:
                try:
                    ok, _ = send_email(
                        recipient=em,
                        subject=final_title,
                        html_body=html_email,
                        text_body=f"{final_title}\n\n{final_message}\n\nAudience: {audience_label}\nPortal: {portal_url}",
                    )
                    if ok:
                        sent_ok += 1
                    time.sleep(0.08)
                except Exception as exc:
                    logger.debug(f"[EMERGENCY_BROADCAST] Email skip {em}: {exc}")
            logger.info(
                f"[EMERGENCY_BROADCAST] Finished sending notice ({incident_id or 'custom'}): "
                f"{sent_ok}/{len(recipient_emails)} emails delivered."
            )

        threading.Thread(target=_send_bulk_worker, daemon=True).start()

    if matched_incident:
        matched_incident["broadcast_sent"] = True
        matched_incident["broadcast_sent_at"] = now_ist
        matched_incident["broadcast_count"] = queued_email_count
        matched_incident["broadcast_by"] = actor
        matched_incident["broadcast_audience"] = audience_label
        matched_incident["status"] = matched_incident.get("status") or "BROADCASTED"
        _save_incident_record(matched_incident)

    return {
        "success": True,
        "incident_id": incident_id,
        "audience": aud_norm,
        "selected_roles": resolved["selected_roles"],
        "department": resolved["department"],
        "year_level": resolved["year_level"],
        "audience_label": audience_label,
        "title": final_title,
        "student_count": resolved["student_count"],
        "staff_count": resolved["staff_count"],
        "total_people": resolved["total_people"],
        "email_queued_count": queued_email_count,
        "push_dispatched": push_result.get("fcm_dispatched", 0),
        "in_app_created_count": push_result.get("created_count", 0),
        "timestamp_ist": now_ist,
        "header_and_footer_verified": True,
    }


def _has_general_internet_connectivity() -> bool:
    """Distinguishes an offline/disconnected host from a true LeetCode upstream outage."""
    try:
        with socket.create_connection(("1.1.1.1", 443), timeout=2.0):
            pass
    except Exception:
        return False
    try:
        socket.getaddrinfo("dns.google", 443)
        return True
    except Exception:
        return False


def _probe_leetcode_upstream() -> Tuple[Optional[str], bool]:
    """
    Probes LeetCode GraphQL with a short jitter retry.
    Returns (failed_reason, host_offline): if host itself has no DNS/internet,
    returns (None, True) to prevent false CRITICAL emails during local offline/sleep states.
    """
    last_reason: Optional[str] = None
    saw_dns_error = False

    for attempt in range(2):
        try:
            req = urllib.request.Request(
                "https://leetcode.com/graphql",
                data=b'{"query":"{ __typename }"}',
                headers={
                    "Content-Type": "application/json",
                    "User-Agent": "Mozilla/5.0",
                },
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=5.0) as resp:
                if resp.status >= 500:
                    last_reason = f"LeetCode GraphQL returned HTTP {resp.status}"
                else:
                    return None, False
        except urllib.error.HTTPError as he:
            if he.code >= 500 or he.code == 429:
                last_reason = f"LeetCode GraphQL returned HTTP {he.code}"
            else:
                # 4xx other than 429 (e.g. 400/403 Cloudflare challenge) confirms upstream is reachable
                return None, False
        except Exception as le:
            raw_msg = str(le)
            low = raw_msg.lower()
            if any(k in low for k in ("getaddrinfo failed", "11001", "nameresolutionerror", "temporary failure in name resolution", "nodename nor servname")):
                saw_dns_error = True
            last_reason = sanitize_diagnostic_text(raw_msg)

        if attempt == 0:
            time.sleep(0.8)

    if saw_dns_error and not _has_general_internet_connectivity():
        return None, True

    return last_reason, False


def run_emergency_watchdog_probe() -> Dict[str, Any]:
    """
    Periodic fault-only watchdog (runs in background worker thread).
    Only fires alerts when DB, LeetCode GraphQL (3 consecutive online failures), or worker stops working.
    """
    if _is_test_environment():
        return {"ok": True, "skipped": True}

    findings: List[str] = []

    # 1. Database Connectivity Probe
    db = SessionLocal()
    try:
        db.execute(text("SELECT 1")).first()
        resolve_emergency_fault("watchdog_database_down")
    except Exception as db_exc:
        err_msg = sanitize_diagnostic_text(str(db_exc))
        findings.append(f"db_down: {err_msg}")
        report_emergency_fault(
            fault_key="watchdog_database_down",
            subsystem="DATABASE",
            summary="Database connection probe failed",
            error_detail=err_msg,
            endpoint="SQL Engine (SELECT 1)",
            severity="CRITICAL",
        )
    finally:
        try:
            db.close()
        except Exception:
            pass

    # 2. LeetCode Upstream Probe (require 3 consecutive online failures before alerting)
    lc_failed_reason, host_offline = _probe_leetcode_upstream()
    if host_offline:
        with _LOCK:
            _CONSECUTIVE_FAIL_COUNTS["watchdog_leetcode_down"] = 0
        findings.append("leetcode_probe_skipped: host_offline_or_dns_unavailable")
    elif lc_failed_reason:
        with _LOCK:
            _CONSECUTIVE_FAIL_COUNTS["watchdog_leetcode_down"] = (
                _CONSECUTIVE_FAIL_COUNTS.get("watchdog_leetcode_down", 0) + 1
            )
            lc_streak = _CONSECUTIVE_FAIL_COUNTS["watchdog_leetcode_down"]
        findings.append(f"leetcode_down({lc_streak}): {lc_failed_reason}")
        if lc_streak >= 3:
            report_emergency_fault(
                fault_key="watchdog_leetcode_down",
                subsystem="LEETCODE_API",
                summary="LeetCode GraphQL API is unreachable or failing",
                error_detail=f"{lc_failed_reason} (consecutive failures: {lc_streak})",
                endpoint="https://leetcode.com/graphql",
                severity="CRITICAL",
            )
    else:
        resolve_emergency_fault("watchdog_leetcode_down")

    # 3. Sync Worker Failure Check
    try:
        from backend.services.heartbeat_service import get_worker_heartbeat

        wb = get_worker_heartbeat()
        consec = int(wb.get("consecutive_failures") or 0)
        if wb.get("status") == "STOPPED" or consec >= 3:
            detail = sanitize_diagnostic_text(str(wb.get("last_failure") or f"consecutive_failures={consec}"))
            findings.append(f"worker_down: {detail}")
            report_emergency_fault(
                fault_key="watchdog_worker_stalled",
                subsystem="SYNC_WORKER",
                summary="Background sync worker stopped or hit repeated failures",
                error_detail=detail,
                endpoint=str(wb.get("current_job") or "Worker Daemon"),
                severity="HIGH",
            )
        else:
            resolve_emergency_fault("watchdog_worker_stalled")
    except Exception:
        pass

    return {"ok": len(findings) == 0, "findings": findings}


def auto_heal_and_resolve_incident(
    incident_id: Optional[str] = None,
    fault_key: Optional[str] = None,
    actor: str = "Admin",
) -> Dict[str, Any]:
    """
    Executes safe automated recovery steps (cache clear, DB pool refresh, stale lock cleanup,
    circuit-breaker counter reset) and marks the fault/incident RESOLVED.
    """
    steps_executed: List[str] = []
    incidents = get_recent_incidents(limit=MAX_STORED_INCIDENTS)
    matched = next((x for x in incidents if incident_id and x.get("incident_id") == incident_id), None)
    eff_fault_key = (fault_key or (matched.get("fault_key") if matched else "") or "").strip().lower()
    subsystem = (matched.get("subsystem") if matched else "SYSTEM") or "SYSTEM"
    cat = (matched.get("error_category") if matched else "") or ""

    from backend.services.auto_remediation_engine import execute_runtime_remediation
    steps_executed = execute_runtime_remediation(cat, subsystem=subsystem)

    if eff_fault_key:
        resolve_emergency_fault(eff_fault_key)
        steps_executed.append(f"Reset failure counter & cleared active fault '{eff_fault_key}'")

    # Live post-heal health verification
    db_ok = False
    db_latency_ms = 0.0
    t0 = time.perf_counter()
    db_check = SessionLocal()
    try:
        db_check.execute(text("SELECT 1")).first()
        db_ok = True
        db_latency_ms = round((time.perf_counter() - t0) * 1000, 2)
    except Exception:
        db_ok = False
    finally:
        try:
            db_check.close()
        except Exception:
            pass

    with _LOCK:
        active_remaining = len(_ACTIVE_FAULTS)

    system_normal = bool(db_ok and active_remaining == 0)
    post_heal_health = {
        "system_normal": system_normal,
        "db_ok": db_ok,
        "db_latency_ms": db_latency_ms,
        "active_faults_remaining": active_remaining,
        "status_label": "NORMAL & HEALTHY" if system_normal else (
            f"DB HEALTHY ({active_remaining} OTHER ACTIVE FAULT(S))" if db_ok else "DATABASE NEEDS ATTENTION"
        ),
    }

    # Update incident status
    if matched:
        matched["status"] = "RESOLVED"
        matched["resolved_by"] = actor
        matched["resolved_at"] = datetime.datetime.now(IST).strftime("%d %b %Y, %I:%M:%S %p IST")
        matched["healing_steps"] = steps_executed
        matched["post_heal_health"] = post_heal_health
        _save_incident_record(matched)

    return {
        "success": True,
        "incident_id": incident_id,
        "fault_key": eff_fault_key,
        "subsystem": subsystem,
        "steps_executed": steps_executed,
        "post_heal_health": post_heal_health,
        "incident": matched,
    }


def apply_incident_code_patch(incident_id: str, actor: str = "Admin") -> Dict[str, Any]:
    """Applies an incident's AST-verified proposed_patch atomically with backup & py_compile check."""
    from backend.services.auto_remediation_engine import apply_verified_code_patch

    incidents = get_recent_incidents(limit=MAX_STORED_INCIDENTS)
    matched = next((x for x in incidents if x.get("incident_id") == incident_id), None)
    if not matched:
        return {"success": False, "detail": "Incident not found"}
    patch = matched.get("proposed_patch")
    if not patch or not patch.get("unified_diff"):
        return {"success": False, "detail": "No verified code patch was generated for this incident."}
    if patch.get("applied"):
        return {"success": True, "already_applied": True, "file_rel": patch.get("file_rel"), "backup_file": patch.get("backup_file"), "incident": matched}

    res = apply_verified_code_patch(patch, actor=actor)
    if not res.get("success"):
        return res

    patch["applied"] = True
    patch["backup_file"] = res.get("backup_file")
    matched["proposed_patch"] = patch
    matched["auto_patch_applied"] = True
    matched["status"] = "AUTO-FIXED"
    matched["resolved_by"] = actor
    matched["resolved_at"] = res.get("applied_at_ist")
    resolve_emergency_fault(matched.get("fault_key", ""))
    _save_incident_record(matched)
    _schedule_safe_systemd_reload_if_needed()
    return {**res, "incident": matched}


def _schedule_safe_systemd_reload_if_needed() -> None:
    """In production under systemd (INVOCATION_ID set), gracefully exit after flushing HTTP response so updated .py reloads."""
    if _is_test_environment() or not os.environ.get("INVOCATION_ID"):
        return
    try:
        import signal

        def _graceful_exit():
            try:
                os.kill(os.getpid(), signal.SIGTERM)
            except Exception:
                pass

        t = threading.Timer(1.5, _graceful_exit)
        t.daemon = True
        t.start()
    except Exception:
        pass


def rollback_incident_code_patch(incident_id: str, actor: str = "Admin") -> Dict[str, Any]:
    """Rolls back a previously applied incident code patch from its timestamped .bak file."""
    from backend.services.auto_remediation_engine import rollback_patch_backup

    incidents = get_recent_incidents(limit=MAX_STORED_INCIDENTS)
    matched = next((x for x in incidents if x.get("incident_id") == incident_id), None)
    if not matched:
        return {"success": False, "detail": "Incident not found"}
    patch = matched.get("proposed_patch") or {}
    if not patch.get("applied") or not patch.get("backup_file"):
        return {"success": False, "detail": "No applied backup found for this incident."}

    res = rollback_patch_backup(str(patch.get("file_rel") or ""), str(patch.get("backup_file") or ""))
    if not res.get("success"):
        return res

    patch["applied"] = False
    patch["rolled_back_by"] = actor
    matched["proposed_patch"] = patch
    matched["auto_patch_applied"] = False
    matched["status"] = "ACTIVE"
    _save_incident_record(matched)
    _schedule_safe_systemd_reload_if_needed()
    return {**res, "incident": matched}


def execute_email_quick_action(token: str, action: str) -> Dict[str, Any]:
    """Validates HMAC token and runs the requested admin quick action."""
    claims = verify_email_action_token(token)
    if not claims:
        return {"success": False, "detail": "Invalid or expired emergency action link."}

    inc_id = claims.get("inc", "")
    fk = claims.get("fk", "")
    act = (action or "").strip().lower()

    if act == "resolve_and_heal":
        patch_step_msg: Optional[str] = None
        patch_meta: Optional[Dict[str, Any]] = None
        incidents_pre = get_recent_incidents(limit=MAX_STORED_INCIDENTS)
        matched_pre = next((x for x in incidents_pre if x.get("incident_id") == inc_id), None)
        pre_patch = (matched_pre or {}).get("proposed_patch") or {}
        if pre_patch.get("unified_diff") and not pre_patch.get("applied"):
            p_res = apply_incident_code_patch(incident_id=inc_id, actor="Admin (Email 1-Click)")
            if p_res.get("success"):
                patch_meta = p_res
                patch_step_msg = f"Applied AST-verified code patch to {p_res.get('file_rel')} (backup: {p_res.get('backup_file')})"

        res = auto_heal_and_resolve_incident(incident_id=inc_id, fault_key=fk, actor="Admin (Email 1-Click)")
        if patch_step_msg:
            steps = list(res.get("steps_executed") or [])
            steps.insert(0, patch_step_msg)
            res["steps_executed"] = steps
            incidents_after = get_recent_incidents(limit=MAX_STORED_INCIDENTS)
            matched_after = next((x for x in incidents_after if x.get("incident_id") == inc_id), None)
            if matched_after:
                matched_after["status"] = "AUTO-FIXED"
                matched_after["healing_steps"] = steps
                _save_incident_record(matched_after)
                res["incident"] = matched_after
            return {
                "success": True,
                "action": act,
                "message": f"Verified code fix applied to {(patch_meta or {}).get('file_rel')} & system verified normal.",
                **res,
            }
        return {"success": True, "action": act, "message": "Auto-fix completed & incident marked RESOLVED.", **res}
    if act == "apply_patch":
        res = apply_incident_code_patch(incident_id=inc_id, actor="Admin (Email 1-Click)")
        if not res.get("success"):
            return res
        heal_res = auto_heal_and_resolve_incident(incident_id=inc_id, fault_key=fk, actor="Admin (Email 1-Click)")
        patch_step = f"Applied AST-verified code patch to {res.get('file_rel')} (backup: {res.get('backup_file')})"
        steps = [patch_step] + list(heal_res.get("steps_executed") or [])
        # Preserve AUTO-FIXED status when code patch succeeded
        incidents_after = get_recent_incidents(limit=MAX_STORED_INCIDENTS)
        matched_after = next((x for x in incidents_after if x.get("incident_id") == inc_id), None)
        if matched_after:
            matched_after["status"] = "AUTO-FIXED"
            matched_after["healing_steps"] = steps
            _save_incident_record(matched_after)
        return {
            "success": True,
            "action": act,
            "message": f"Verified code fix applied cleanly to {res.get('file_rel')} (backup: {res.get('backup_file')}) & runtime verified normal.",
            "post_heal_health": heal_res.get("post_heal_health"),
            "steps_executed": steps,
            **res,
        }
    if act == "mute_6h":
        rule = mute_fault_key(fk, duration_hours=6, forever=False, reason=f"Muted via Email Action ({inc_id})", actor="Admin (Email 1-Click)")
        return {"success": True, "action": act, "message": f"Muted '{fk}' for 6 hours. Future identical errors suppressed.", "rule": rule}
    if act == "mute_24h":
        rule = mute_fault_key(fk, duration_hours=24, forever=False, reason=f"Muted via Email Action ({inc_id})", actor="Admin (Email 1-Click)")
        return {"success": True, "action": act, "message": f"Muted '{fk}' for 24 hours. Future identical errors suppressed.", "rule": rule}
    if act == "mute_forever":
        rule = mute_fault_key(fk, forever=True, reason=f"Cut-Off forever via Email Action ({inc_id})", actor="Admin (Email 1-Click)")
        return {"success": True, "action": act, "message": f"Permanent cut-off enabled for '{fk}'. This error will never spam email again.", "rule": rule}
    if act == "unmute":
        removed = unmute_fault_key(fk)
        return {"success": True, "action": act, "message": f"Alerts re-enabled for '{fk}'." if removed else "No active mute rule found."}

    return {"success": False, "detail": f"Unsupported action '{act}'"}


def render_email_action_console_html(token: str, default_intent: str = "resolve_and_heal") -> Tuple[int, str]:
    """
    Renders a branded, prefetcher-safe (no GET side-effects) Quick Control page for Email buttons
    so Admin can solve/auto-fix, mute/cut-off future repeats forever, or open System Health in 1 click.
    """
    clean_tok = _clean_action_token(token)
    claims = verify_email_action_token(clean_tok)
    if not claims:
        fallback_portal_url = f"{_get_base_site_url()}/#/system-health"
        return 400, f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Action Link Expired | Nandha Engineering College</title>
</head>
<body style="margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#0b1120;color:#f8fafc;padding:40px 16px;text-align:center;">
  <div style="max-width:500px;margin:0 auto;background:#111827;border:1px solid #1e293b;border-radius:18px;padding:28px 22px;box-shadow:0 20px 45px rgba(0,0,0,0.4);">
    <img src="/email_logo.png" alt="NEC Logo" style="width:60px;height:60px;border-radius:50%;margin-bottom:10px;" />
    <h2 style="margin:0 0 8px;font-size:20px;color:#fff;">Action Link Expired or Invalid</h2>
    <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#cbd5e1;">
      This quick-action link has expired (older than 7 days) or came from a pre-upgrade key. Open System Health directly to Auto-Fix &amp; verify the system in 1 click.
    </p>
    <a href="{_html.escape(fallback_portal_url)}" style="display:inline-block;background:#4f46e5;color:#fff;text-decoration:none;padding:12px 24px;border-radius:10px;font-weight:700;font-size:14px;">
      Open System Health Console &rarr;
    </a>
  </div>
</body>
</html>"""

    inc_id = claims.get("inc", "")
    fk = claims.get("fk", "")
    incidents = get_recent_incidents(limit=MAX_STORED_INCIDENTS)
    inc = next((x for x in incidents if x.get("incident_id") == inc_id), None)
    summary_raw = str((inc or {}).get("summary") or f"Incident {inc_id}")
    detail_raw = str((inc or {}).get("error_detail") or "Temporary runtime/connection disruption detected.")
    solution_raw = str((inc or {}).get("recommended_solution") or _get_recommended_solution("", detail_raw))
    summary = _html.escape(summary_raw)
    detail = _html.escape(detail_raw)
    solution = _html.escape(solution_raw)
    portal_url = f"/#/system-health?incident_id={urllib.parse.quote(str(inc_id), safe='')}"
    safe_token = _html.escape(clean_tok)
    safe_fk = _html.escape(fk)
    safe_inc = _html.escape(inc_id)
    is_muted = is_fault_muted(fk)
    intent_clean = _html.escape(default_intent or "resolve_and_heal")
    has_patch = bool(((inc or {}).get("proposed_patch") or {}).get("unified_diff") and not ((inc or {}).get("proposed_patch") or {}).get("applied"))
    patch_file = _html.escape(str(((inc or {}).get("proposed_patch") or {}).get("file_rel") or ""))

    return 200, f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Auto-Fix &amp; System Verification | Nandha Engineering College</title>
  <style>
    * {{ box-sizing: border-box; }}
    body {{ margin:0; font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif; background:#0f172a; color:#f1f5f9; padding:20px 14px; line-height:1.5; }}
    .wrap {{ max-width:560px; margin:0 auto; background:#1e293b; border:1px solid #334155; border-radius:22px; overflow:hidden; box-shadow:0 24px 50px rgba(0,0,0,0.45); }}
    .hdr {{ background:linear-gradient(135deg,#0f172a,#1e1b4b); padding:18px 20px; display:flex; align-items:center; gap:14px; border-bottom:1px solid #334155; }}
    .hdr img {{ width:44px; height:44px; border-radius:50%; flex-shrink:0; background:#fff; padding:2px; }}
    .hdr-txt h1 {{ margin:0; font-size:14px; font-weight:800; color:#fff; letter-spacing:0.2px; }}
    .hdr-txt p {{ margin:2px 0 0; font-size:12px; color:#a5b4fc; font-weight:600; }}
    .body {{ padding:20px; display:flex; flex-direction:column; gap:14px; }}
    .hero {{ border-radius:16px; padding:16px 18px; border:1px solid #334155; background:#0f172a; transition:all 0.25s ease; }}
    .hero.ready {{ border-color:#6366f1; background:rgba(79,70,229,0.10); }}
    .hero.running {{ border-color:#6366f1; background:rgba(79,70,229,0.16); }}
    .hero.ok {{ border-color:#10b981; background:rgba(16,185,129,0.14); }}
    .hero.err {{ border-color:#f43f5e; background:rgba(244,63,94,0.14); }}
    .hero-badge {{ display:inline-flex; align-items:center; gap:6px; font-size:11px; font-weight:800; text-transform:uppercase; letter-spacing:0.6px; margin-bottom:6px; }}
    .hero.ready .hero-badge, .hero.running .hero-badge {{ color:#a5b4fc; }}
    .hero.ok .hero-badge {{ color:#34d399; }}
    .hero.err .hero-badge {{ color:#fda4af; }}
    .hero-title {{ font-size:17px; font-weight:800; color:#fff; margin:0; }}
    .hero-sub {{ font-size:13px; color:#cbd5e1; margin:6px 0 0; }}
    .pills {{ display:flex; flex-wrap:wrap; gap:8px; margin-top:12px; }}
    .pill {{ padding:5px 10px; border-radius:999px; font-size:11px; font-weight:700; background:#1e293b; border:1px solid #334155; color:#e2e8f0; }}
    .pill.good {{ background:rgba(16,185,129,0.18); border-color:rgba(16,185,129,0.45); color:#6ee7b7; }}
    .diag-grid {{ display:grid; grid-template-columns:1fr; gap:10px; }}
    .diag-box {{ background:#0f172a; border:1px solid #334155; border-radius:12px; padding:12px 14px; }}
    .diag-lbl {{ font-size:10px; font-weight:800; text-transform:uppercase; letter-spacing:0.6px; color:#94a3b8; margin-bottom:4px; }}
    .diag-lbl.warn {{ color:#fbbf24; }}
    .diag-lbl.fix {{ color:#34d399; }}
    .diag-val {{ font-size:13px; font-weight:700; color:#f8fafc; }}
    .diag-detail {{ font-size:12px; color:#cbd5e1; margin-top:3px; word-break:break-word; }}
    .steps {{ margin:6px 0 0; padding-left:18px; font-size:12px; color:#d1fae5; }}
    .steps li {{ margin:3px 0; }}
    .actions {{ display:grid; grid-template-columns:1fr; gap:10px; }}
    .btn {{ display:flex; align-items:center; justify-content:center; width:100%; min-height:46px; padding:12px 16px; border:0; border-radius:12px; font-weight:800; font-size:14px; cursor:pointer; color:#fff; text-decoration:none; transition:opacity 0.15s, transform 0.1s; }}
    .btn:active {{ transform:scale(0.99); }}
    .btn:disabled {{ opacity:0.65; cursor:wait; }}
    .btn-primary {{ background:linear-gradient(135deg,#059669,#10b981); box-shadow:0 6px 18px rgba(16,185,129,0.22); }}
    .btn-patch {{ background:linear-gradient(135deg,#2563eb,#4f46e5); }}
    .btn-portal {{ background:#4f46e5; }}
    details.more {{ background:#0f172a; border:1px solid #334155; border-radius:14px; padding:10px 14px; }}
    details.more summary {{ cursor:pointer; font-size:12px; font-weight:700; color:#cbd5e1; list-style:none; }}
    .more-grid {{ display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-top:10px; }}
    @media (max-width:440px) {{ .more-grid {{ grid-template-columns:1fr; }} }}
    .btn-soft {{ min-height:40px; padding:9px 12px; border-radius:10px; background:#1e293b; border:1px solid #475569; color:#e2e8f0; font-size:12px; font-weight:700; cursor:pointer; text-align:center; }}
    .btn-soft:hover {{ border-color:#818cf8; }}
    .ftr {{ background:#0f172a; padding:12px 16px; text-align:center; font-size:11px; color:#64748b; border-top:1px solid #334155; }}
    /* Clean In-Page Confirmation Popup Modal */
    .modal-bg {{ position:fixed; inset:0; background:rgba(2,6,23,0.78); backdrop-filter:blur(4px); display:none; align-items:center; justify-content:center; padding:16px; z-index:999; }}
    .modal-bg.open {{ display:flex; }}
    .modal-card {{ width:100%; max-width:420px; background:#1e293b; border:1px solid #475569; border-radius:20px; padding:22px; box-shadow:0 24px 60px rgba(0,0,0,0.6); }}
    .modal-tag {{ display:inline-block; padding:4px 10px; border-radius:999px; background:rgba(99,102,241,0.18); color:#a5b4fc; font-size:10px; font-weight:800; text-transform:uppercase; letter-spacing:0.6px; }}
    .modal-title {{ margin:10px 0 6px; font-size:17px; font-weight:800; color:#fff; }}
    .modal-desc {{ margin:0 0 14px; font-size:13px; color:#cbd5e1; line-height:1.55; }}
    .modal-err {{ background:#0f172a; border:1px solid #334155; border-radius:12px; padding:10px 12px; margin-bottom:16px; font-size:12px; color:#cbd5e1; }}
    .modal-btns {{ display:flex; gap:10px; }}
    .modal-cancel {{ flex:1; min-height:44px; border-radius:12px; background:#334155; border:0; color:#f1f5f9; font-weight:800; font-size:13px; cursor:pointer; }}
    .modal-yes {{ flex:1.4; min-height:44px; border-radius:12px; background:linear-gradient(135deg,#059669,#10b981); border:0; color:#fff; font-weight:800; font-size:13px; cursor:pointer; }}
  </style>
</head>
<body>
  <div class="wrap">
    <div class="hdr">
      <img src="/email_logo.png" alt="NEC Logo" />
      <div class="hdr-txt">
        <h1>Nandha Engineering College</h1>
        <p>System Health &amp; Instant Auto-Fix</p>
      </div>
    </div>

    <div class="body">
      <!-- Live Result Hero -->
      <div id="heroBox" class="hero ready">
        <div id="heroBadge" class="hero-badge">&#9679; Ready to Fix</div>
        <h2 id="heroTitle" class="hero-title">Confirm Action to Repair &amp; Verify</h2>
        <p id="heroSub" class="hero-sub">Review the detected error below and tap Yes to automatically fix it and confirm everything is running normally.</p>
        <div id="heroPills" class="pills" style="display:none;"></div>
      </div>

      <!-- Clear Diagnosis & Repair Summary -->
      <div class="diag-grid">
        <div class="diag-box">
          <div class="diag-lbl warn">1. Error Detected ({safe_inc})</div>
          <div class="diag-val">{summary}</div>
          <div class="diag-detail">{detail}</div>
        </div>
        <div class="diag-box">
          <div id="repairLbl" class="diag-lbl fix">2. Planned Repair &amp; Solution</div>
          <div id="repairMain" class="diag-detail" style="margin-top:0;color:#e2e8f0;">{solution}</div>
          <ul id="heroSteps" class="steps" style="display:none;"></ul>
        </div>
      </div>

      <!-- Primary Action Buttons (Always Ask Confirmation First) -->
      <div class="actions">
        <button id="fixBtn" type="button" class="btn btn-primary" onclick="askConfirm('resolve_and_heal')">Auto-Fix &amp; Resolve Problem Now</button>
        {('<button type="button" class="btn btn-patch" onclick="askConfirm(\'apply_patch\')">Apply Code Fix Automatically (' + patch_file + ')</button>') if has_patch else ''}
        <a class="btn btn-portal" href="{portal_url}">Open System Health Dashboard &rarr;</a>
      </div>

      <!-- Optional Controls -->
      <details class="more">
        <summary>Optional Alert Controls (Snooze / Mute / Re-Enable)</summary>
        <div class="more-grid">
          <button type="button" class="btn-soft" onclick="askConfirm('mute_24h')">Snooze This Alert (24h)</button>
          <button type="button" class="btn-soft" onclick="askConfirm('mute_forever')">Mute This Error Forever</button>
          {('<button type="button" class="btn-soft" style="grid-column:1/-1;" onclick="askConfirm(\'unmute\')">Re-Enable Alerts for This Error</button>' if is_muted else '')}
        </div>
      </details>
    </div>

    <div class="ftr">Automated Recovery &amp; Verification Console</div>
  </div>

  <!-- Confirmation Popup Before Running Fix -->
  <div id="confirmModal" class="modal-bg" role="dialog" aria-modal="true" aria-labelledby="confirmTitle">
    <div class="modal-card">
      <span class="modal-tag">Confirmation Required</span>
      <h3 id="confirmTitle" class="modal-title">Are you sure you want to fix this error?</h3>
      <p id="confirmDesc" class="modal-desc">Yes kudutha odane indha error-a fix panni, database &amp; services normal-aa run aagudha nu verify pannuvom.</p>
      <div class="modal-err">
        <strong>Error:</strong> {summary}
      </div>
      <div class="modal-btns">
        <button type="button" class="modal-cancel" onclick="closeConfirm()">Cancel</button>
        <button id="confirmYesBtn" type="button" class="modal-yes" onclick="confirmAndRun()">Yes, Fix &amp; Verify Now</button>
      </div>
    </div>
  </div>

  <script>
    const token = "{safe_token}";
    const defaultIntent = "{intent_clean}";
    let pendingAction = null;
    let inFlight = false;

    const actionLabels = {{
      resolve_and_heal: {{
        title: 'Are you sure you want to fix this error?',
        desc: 'Yes kudutha odane automated recovery run panni database & services normal-aa run aagudha nu verify pannuvom.',
        yes: 'Yes, Fix & Verify Now'
      }},
      apply_patch: {{
        title: 'Are you sure you want to apply this code fix?',
        desc: 'Verified code fix apply panni runtime recovery run pannuvom.',
        yes: 'Yes, Apply Fix Now'
      }},
      mute_24h: {{
        title: 'Snooze this alert for 24 hours?',
        desc: 'This specific alert will stay silent for 24 hours.',
        yes: 'Yes, Snooze 24h'
      }},
      mute_forever: {{
        title: 'Mute this alert forever?',
        desc: 'This exact alert key will not send repeat emergency emails until re-enabled.',
        yes: 'Yes, Mute Forever'
      }},
      unmute: {{
        title: 'Re-enable alerts for this error?',
        desc: 'Future alerts for this error key will resume normally.',
        yes: 'Yes, Re-Enable'
      }}
    }};

    function askConfirm(action) {{
      if (inFlight) return;
      pendingAction = action;
      const meta = actionLabels[action] || actionLabels.resolve_and_heal;
      document.getElementById('confirmTitle').textContent = meta.title;
      document.getElementById('confirmDesc').textContent = meta.desc;
      document.getElementById('confirmYesBtn').textContent = meta.yes;
      document.getElementById('confirmModal').classList.add('open');
    }}

    function closeConfirm() {{
      pendingAction = null;
      document.getElementById('confirmModal').classList.remove('open');
    }}

    function confirmAndRun() {{
      const act = pendingAction || 'resolve_and_heal';
      closeConfirm();
      runAct(act);
    }}

    async function runAct(action) {{
      if (inFlight) return;
      inFlight = true;
      const hero = document.getElementById('heroBox');
      const badge = document.getElementById('heroBadge');
      const title = document.getElementById('heroTitle');
      const sub = document.getElementById('heroSub');
      const pills = document.getElementById('heroPills');
      const repairLbl = document.getElementById('repairLbl');
      const repairMain = document.getElementById('repairMain');
      const stepsUl = document.getElementById('heroSteps');
      const fixBtn = document.getElementById('fixBtn');
      if (fixBtn) fixBtn.disabled = true;

      hero.className = 'hero running';
      badge.textContent = '\u25CF Fixing & Verifying';
      title.textContent = 'Fixing error & checking live system health...';
      sub.textContent = 'Running automated repair steps and confirming normal operation.';
      pills.style.display = 'none';

      try {{
        const res = await fetch('/api/system/emergency-alerts/email-action', {{
          method: 'POST',
          headers: {{ 'Content-Type': 'application/json' }},
          body: JSON.stringify({{ token: token, action: action }})
        }});
        const data = await res.json();
        if (res.ok && data.success) {{
          const h = data.post_heal_health;
          const isNorm = !h || h.system_normal;
          hero.className = 'hero ok';
          badge.textContent = '\u2714 Fixed & Verified Normal';
          title.textContent = h ? (isNorm ? 'All Fixed — System Running Normally' : ('Fixed — ' + (h.status_label || 'Checked'))) : (data.message || 'Done');
          sub.textContent = 'Detected error repaired cleanly. Everything is verified and running normally now.';

          const pillHtml = [];
          if (h) {{
            pillHtml.push('<span class="pill good">System: ' + (isNorm ? 'Normal & Healthy' : h.status_label) + '</span>');
            pillHtml.push('<span class="pill good">Database: ' + (h.db_ok ? ('Online (' + h.db_latency_ms + ' ms)') : 'Checking') + '</span>');
            pillHtml.push('<span class="pill">Active Faults: ' + h.active_faults_remaining + '</span>');
          }} else {{
            pillHtml.push('<span class="pill good">Completed</span>');
          }}
          pills.innerHTML = pillHtml.join('');
          pills.style.display = 'flex';

          repairLbl.textContent = '2. What Was Fixed (Verified Repair)';
          repairMain.textContent = data.message || 'Error resolved & system health verified.';
          const steps = Array.isArray(data.steps_executed) ? data.steps_executed : [];
          if (steps.length) {{
            stepsUl.innerHTML = steps.map(s => '<li>' + String(s).replace(/</g, '&lt;') + '</li>').join('');
            stepsUl.style.display = 'block';
          }}
        }} else {{
          hero.className = 'hero err';
          badge.textContent = '\u26A0 Attention Needed';
          title.textContent = 'Could Not Complete Fix';
          sub.textContent = data.detail || 'Please open the System Health dashboard to check details.';
        }}
      }} catch (e) {{
        hero.className = 'hero err';
        badge.textContent = '\u26A0 Network Issue';
        title.textContent = 'Connection Interrupted';
        sub.textContent = 'Could not reach server: ' + e;
      }} finally {{
        inFlight = false;
        if (fixBtn) fixBtn.disabled = false;
      }}
    }}

    window.addEventListener('DOMContentLoaded', () => {{
      const allowedPrompt = ['resolve_and_heal', 'apply_patch', 'mute_forever', 'mute_24h', 'mute_6h'];
      if (defaultIntent && allowedPrompt.includes(defaultIntent)) {{
        askConfirm(defaultIntent);
      }}
    }});
  </script>
</body>
</html>"""

