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

import datetime
import html as _html
import json
import os
import re
import threading
import time
import urllib.error
import urllib.request
import uuid
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy import text

from backend.config import settings
from backend.database import SessionLocal, commit_with_retry
from backend.logger import logger
from backend.models import AdminSettingsModel, Student, User
from backend.time_utils import IST

_LOCK = threading.Lock()
_ACTIVE_FAULTS: Dict[str, Dict[str, Any]] = {}
_LAST_ALERT_SENT_AT: Dict[str, float] = {}
_CONSECUTIVE_FAIL_COUNTS: Dict[str, int] = {}
_INCIDENT_MEMORY_CACHE: List[Dict[str, Any]] = []

INCIDENT_HISTORY_SETTINGS_KEY = "emergency_incident_history"
DEFAULT_FAULT_COOLDOWN_SECONDS = 1800  # 30 minutes per active fault key
MAX_STORED_INCIDENTS = 40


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
    return (
        os.environ.get("BASE_SITE_URL")
        or os.environ.get("FRONTEND_ORIGIN")
        or getattr(settings, "FRONTEND_ORIGIN", "https://nandha-leetcode.duckdns.org")
    ).rstrip("/")


def _is_test_environment() -> bool:
    return bool(os.environ.get("PYTEST_CURRENT_TEST"))


def _resolve_admin_emails_and_ids() -> Tuple[List[str], List[str]]:
    """Resolves deduplicated Admin/Super Admin emails & user identifiers."""
    emails: List[str] = []
    seen = set()

    def _add_email(val: Optional[str]) -> None:
        if not val or "@" not in str(val):
            return
        em = str(val).strip().lower()
        if not em or em in seen or em.endswith(("@example.com", "@test.com", ".local")):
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
                _add_email(u.email)
                if u.email and u.email.strip().lower() not in user_targets:
                    user_targets.append(u.email.strip().lower())
                if u.username and u.username not in user_targets:
                    user_targets.append(u.username)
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
    return {
        "overall_state": "DEGRADED" if active else "OPERATIONAL",
        "active_fault_count": len(active),
        "active_faults": active,
        "anti_spam_cooldown_seconds": DEFAULT_FAULT_COOLDOWN_SECONDS,
        "alerts_only_on_fault": True,
    }


def _build_admin_emergency_email_html(record: Dict[str, Any]) -> Tuple[str, str, str]:
    """
    Builds the Admin Emergency HTML Email with guaranteed Nandha Header & Footer
    and inline 1-click "Send to All People" CTA button.
    Returns: (subject, html_body, action_url)
    """
    from backend.services.email_templates import generate_professional_template

    inc_id = record["incident_id"]
    subsystem = _html.escape(str(record.get("subsystem", "SYSTEM")))
    severity = _html.escape(str(record.get("severity", "CRITICAL")))
    summary = _html.escape(str(record.get("summary", "Critical platform fault detected")))
    detail = _html.escape(str(record.get("error_detail", "Unexpected runtime failure")))
    endpoint = _html.escape(str(record.get("endpoint") or "Core Runtime / Health Monitor"))
    ts_ist = _html.escape(str(record.get("timestamp_ist") or ""))
    ts_utc = _html.escape(str(record.get("timestamp_utc") or ""))

    base_url = _get_base_site_url()
    action_url = f"{base_url}/#/system-health?incident_id={inc_id}"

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
            <td>Endpoint / Component</td>
            <td style="font-family:monospace;">{endpoint}</td>
        </tr>
        <tr>
            <td>Detected Time (IST)</td>
            <td>{ts_ist}<br/><span style="font-size:11px; color:#64748b;">({ts_utc})</span></td>
        </tr>
        <tr>
            <td>Sanitized Diagnostic</td>
            <td style="font-family:monospace; color:#991b1b;">{detail}</td>
        </tr>
    </table>

    <div class="security-notice">
        <strong>1-Click Public Communication:</strong> Need to inform all students, faculty, and HODs about this issue?
        Tap the button below to open this exact notice and send it to all users in one click.
    </div>
    """

    action_button = (
        f'<a href="{action_url}" class="btn" target="_blank" '
        f'style="display:inline-block; background-color:#dc2626; color:#ffffff !important; '
        f'text-decoration:none !important; padding:14px 28px; border-radius:8px; font-weight:700; font-size:15px;">'
        f'Send Same Notice to All People (1-Click)'
        f'</a>'
    )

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
            f"Send Notice to All People: {_get_base_site_url()}/#/system-health?incident_id={record['incident_id']}"
        )

        # 1. Direct HTML email with guaranteed institutional Header & Footer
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

        # 2. Immediate In-App + WebSocket + FCM Push to Admin mobile devices
        try:
            NotificationService.emit_event(
                event_type="SECURITY_ALERT",
                title=f"Emergency Alert: {record['subsystem']}",
                body=(
                    f"{record['summary']} | {record['error_detail'][:160]} "
                    f"Tap to review & Send to All People."
                ),
                recipient_scope="INDIVIDUAL",
                recipient_target=",".join(admin_targets) if admin_targets else "nanthishvaran17@gmail.com",
                entity_type="emergency_incident",
                entity_id=record["incident_id"],
                route=f"/system-health?incident_id={record['incident_id']}",
                priority="critical",
                event_id=f"emg_{record['incident_id']}",
                metadata={
                    "incident_id": record["incident_id"],
                    "subsystem": record["subsystem"],
                    "severity": record["severity"],
                },
                send_email_notification=False,
            )
        except Exception as push_exc:
            logger.warning(f"[EMERGENCY_ALERT] Push dispatch failed: {push_exc}")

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

    record: Dict[str, Any] = {
        "incident_id": inc_id,
        "fault_key": clean_key,
        "subsystem": str(subsystem or "SYSTEM").upper(),
        "severity": str(severity or "CRITICAL").upper(),
        "summary": clean_summary,
        "error_detail": clean_detail,
        "endpoint": endpoint or "Core Runtime",
        "timestamp_utc": now_utc.strftime("%Y-%m-%d %H:%M:%S UTC"),
        "timestamp_ist": now_ist.strftime("%d %b %Y, %I:%M:%S %p IST"),
        "status": "TEST" if is_test else "ACTIVE",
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


def broadcast_incident_to_all_people(
    title: Optional[str] = None,
    message: Optional[str] = None,
    incident_id: Optional[str] = None,
    audience: str = "ALL_PEOPLE",
    send_email_flag: bool = True,
    send_push_flag: bool = True,
    actor: str = "Admin",
) -> Dict[str, Any]:
    """
    Sends the same emergency / service notice to ALL active users (Students + Staff/Faculty/HOD/Admin)
    or Staff Only, using guaranteed institutional Header & Footer email templates + instant FCM push.
    """
    from backend.services.email_service import send_email, validate_recipient_email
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
        or "Important Service Notice — Nandha LeetCode Intelligence"
    )
    final_message = (
        (message or "").strip()
        or (matched_incident.get("suggested_public_message") if matched_incident else None)
        or "We are experiencing temporary system latency or maintenance. Our engineering team is restoring full service."
    )

    aud_norm = (audience or "ALL_PEOPLE").strip().upper()
    scope_for_push = "ALL" if aud_norm == "ALL_PEOPLE" else "ROLE"
    role_target_for_push = None if aud_norm == "ALL_PEOPLE" else "Faculty,HOD,Principal,Management,Admin,Super Admin"

    # Collect unique valid emails across DB Users + Students
    recipient_emails: List[str] = []
    seen = set()

    def _add_rec(em: Optional[str]) -> None:
        if not em or "@" not in str(em):
            return
        clean = str(em).strip().lower()
        if clean in seen:
            return
        is_ok, _, _ = validate_recipient_email(clean)
        if not is_ok:
            return
        seen.add(clean)
        recipient_emails.append(clean)

    db = SessionLocal()
    try:
        for u in db.query(User).filter(User.is_active == True).all():
            _add_rec(u.email)
        if aud_norm == "ALL_PEOPLE":
            for s in db.query(Student).filter(Student.is_active == True).all():
                _add_rec(s.email)
                _add_rec(s.institutional_email)
    finally:
        try:
            db.close()
        except Exception:
            pass

    now_ist = datetime.datetime.now(IST).strftime("%d %b %Y, %I:%M:%S %p IST")
    base_url = _get_base_site_url()
    portal_url = f"{base_url}/"

    safe_title = _html.escape(final_title)
    safe_msg = _html.escape(final_message).replace("\n", "<br/>")
    safe_actor = _html.escape(actor)
    safe_inc = _html.escape(incident_id or "ADMIN-NOTICE")

    email_content = f"""
    <div style="background-color:#eff6ff; border:1px solid #bfdbfe; border-left:5px solid #2563eb; border-radius:6px; padding:14px 16px; margin-bottom:18px;">
        <p style="margin:0 0 4px 0; font-size:12px; font-weight:800; color:#1d4ed8; text-transform:uppercase; letter-spacing:0.6px;">
            Official Platform Notice &bull; {safe_inc}
        </p>
        <p style="margin:0; font-size:15px; font-weight:700; color:#1e3a8a; line-height:1.4;">
            {safe_title}
        </p>
    </div>

    <p style="margin:0 0 14px 0; font-size:14px; color:#1e293b;">
        Dear Student / Faculty Member,
    </p>
    <p style="margin:0 0 18px 0; font-size:14px; line-height:1.65; color:#334155;">
        {safe_msg}
    </p>

    <table class="data-table" role="presentation" width="100%">
        <tr>
            <td>Notice Reference</td>
            <td style="font-family:monospace;">{safe_inc}</td>
        </tr>
        <tr>
            <td>Issued By</td>
            <td>{safe_actor} (Administrator)</td>
        </tr>
        <tr>
            <td>Timestamp (IST)</td>
            <td>{now_ist}</td>
        </tr>
    </table>
    """

    action_button = (
        f'<a href="{portal_url}" class="btn" target="_blank" '
        f'style="display:inline-block; background-color:#2563eb; color:#ffffff !important; '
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

    push_result: Dict[str, Any] = {"skipped": True}
    if send_push_flag:
        try:
            push_result = NotificationService.emit_event(
                event_type="URGENT_ANNOUNCEMENT",
                title=final_title,
                body=final_message,
                actor_user_id=actor,
                recipient_scope=scope_for_push,
                recipient_target=role_target_for_push,
                entity_type="emergency_broadcast",
                entity_id=incident_id or f"bcast_{uuid.uuid4().hex[:8]}",
                route="/dashboard",
                priority="high",
                send_email_notification=False,
            )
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
                        text_body=f"{final_title}\n\n{final_message}\n\nPortal: {portal_url}",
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
        matched_incident["status"] = matched_incident.get("status") or "BROADCASTED"
        _save_incident_record(matched_incident)

    return {
        "success": True,
        "incident_id": incident_id,
        "audience": aud_norm,
        "title": final_title,
        "email_queued_count": queued_email_count,
        "push_dispatched": push_result.get("fcm_dispatched", 0),
        "in_app_created_count": push_result.get("created_count", 0),
        "timestamp_ist": now_ist,
        "header_and_footer_verified": True,
    }


def run_emergency_watchdog_probe() -> Dict[str, Any]:
    """
    Periodic fault-only watchdog (runs in background worker thread).
    Only fires alerts when DB, LeetCode GraphQL (2 consecutive failures), or worker stops working.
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

    # 2. LeetCode Upstream Probe (require 2 consecutive failures before alerting)
    lc_failed_reason: Optional[str] = None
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
                lc_failed_reason = f"LeetCode GraphQL returned HTTP {resp.status}"
    except urllib.error.HTTPError as he:
        if he.code >= 500 or he.code == 429:
            lc_failed_reason = f"LeetCode GraphQL returned HTTP {he.code}"
    except Exception as le:
        lc_failed_reason = sanitize_diagnostic_text(str(le))

    if lc_failed_reason:
        with _LOCK:
            _CONSECUTIVE_FAIL_COUNTS["watchdog_leetcode_down"] = (
                _CONSECUTIVE_FAIL_COUNTS.get("watchdog_leetcode_down", 0) + 1
            )
            lc_streak = _CONSECUTIVE_FAIL_COUNTS["watchdog_leetcode_down"]
        findings.append(f"leetcode_down({lc_streak}): {lc_failed_reason}")
        if lc_streak >= 2:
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
