"""
Centralized Email Template & Mail Branding Registry.
Allows administrators to inspect, customize, preview, test-send, toggle, and reset
all institutional email templates from the Admin UI without touching Python code.
"""

from __future__ import annotations

import copy
import html
import json
import threading
import time
from typing import Any, Dict, List, Optional

from backend.config import settings
from backend.logger import logger

EMAIL_TEMPLATES_SETTINGS_KEY = "EMAIL_TEMPLATE_OVERRIDES"
EMAIL_BRANDING_SETTINGS_KEY = "EMAIL_BRANDING_CONFIG"

_CACHE_TTL_SECONDS = 5.0
_CACHE_LOCK = threading.Lock()
_CACHED_OVERRIDES: Optional[Dict[str, Dict[str, Any]]] = None
_OVERRIDES_EXPIRES_AT: float = 0.0
_CACHED_BRANDING: Optional[Dict[str, str]] = None
_BRANDING_EXPIRES_AT: float = 0.0


class _SafeFormatDict(dict):
    def __missing__(self, key: str) -> str:
        return "{" + str(key) + "}"


DEFAULT_EMAIL_BRANDING: Dict[str, str] = {
    "institution_title": settings.COLLEGE_NAME,
    "system_subtitle": "LeetCode Intelligence System",
    "footer_tagline": "Student Performance • Contest Intelligence • Analytics • Reports",
    "footer_disclaimer": "This is an automated system-generated email. Please do not reply to this message.",
    "signature_name": "Nandha LeetCode Intelligence",
    "signature_org": "Nandha Engineering College (Autonomous)",
}


EMAIL_TEMPLATE_CATALOG: List[Dict[str, Any]] = [
    {
        "id": "staff_created",
        "name": "Staff Welcome & Account Setup",
        "category": "Staff & Admin",
        "description": "Sent to a newly created staff member with their role summary and secure account setup link.",
        "trigger": "Admin -> Add Staff Member (when 'Send welcome email' is checked)",
        "can_disable": True,
        "has_cta": True,
        "variables": ["staff_name", "role", "staff_email", "username"],
        "sample_context": {
            "staff_name": "Dr. A. Ramanathan",
            "role": "Faculty Mentor",
            "staff_email": "ramanathan@nandhaengg.org",
            "username": "ramanathan",
        },
        "defaults": {
            "enabled": True,
            "subject": "Nandha Engineering College — Institutional Account Created",
            "title": "Nandha Engineering College — Institutional Account Created",
            "intro": "Your institutional account has been successfully created.",
            "notice": "For security, your password is not included in this email. If you did not expect this account, please contact the system administrator.",
            "cta_label": "Set Up My Account",
        },
    },
    {
        "id": "admin_staff_created",
        "name": "Admin Audit Alert — Staff Created",
        "category": "Staff & Admin",
        "description": "Audit confirmation sent to the Administrator whenever a new staff account is provisioned.",
        "trigger": "Admin -> Add Staff Member (Admin confirmation mail)",
        "can_disable": True,
        "has_cta": True,
        "variables": ["staff_name", "role", "department", "email", "created_by"],
        "sample_context": {
            "staff_name": "Dr. A. Ramanathan",
            "role": "Faculty Mentor",
            "department": "CSE",
            "email": "ramanathan@nandhaengg.org",
            "created_by": "Nanthishvaran S (ADMIN)",
        },
        "defaults": {
            "enabled": True,
            "subject": "Staff Account Created | {staff_name} | Nandha Engineering College",
            "title": "Staff Account Created Successfully",
            "intro": "A new staff account has been successfully created in the Nandha Engineering College LeetCode Intelligence System.",
            "notice": "For security reasons, passwords, OTPs, authentication tokens, API keys, and other confidential credentials must never be included in this email. If any account information is incorrect, the Administrator can review and update the account from the administration panel.",
            "cta_label": "View Staff Account",
        },
    },
    {
        "id": "reporting_manager_assigned",
        "name": "Reporting Manager / HOD Assignment",
        "category": "Staff & Admin",
        "description": "Notifies a Department HOD or Reporting Manager when a new staff member is assigned under them.",
        "trigger": "Admin -> Add Staff Member with Reporting Manager",
        "can_disable": True,
        "has_cta": True,
        "variables": ["manager_name", "manager_role", "staff_name", "staff_role", "staff_dept", "staff_email", "created_by"],
        "sample_context": {
            "manager_name": "Dr. M. Senthilkumar",
            "manager_role": "Department HOD",
            "staff_name": "Dr. A. Ramanathan",
            "staff_role": "Faculty Mentor",
            "staff_dept": "IT",
            "staff_email": "ramanathan@nandhaengg.org",
            "created_by": "Administrator",
        },
        "defaults": {
            "enabled": True,
            "subject": "Staff Assigned | {staff_name} ({staff_role}) | Nandha Engineering College",
            "title": "New Staff Member Assigned Under Your Reporting Line",
            "intro": "A new staff account has been created and assigned to report directly to you.",
            "notice": "As their designated Reporting Manager, you can monitor their assigned students, review verification requests, and coordinate departmental mentoring activities.",
            "cta_label": "View in Portal",
        },
    },
    {
        "id": "staff_updated",
        "name": "Staff Profile Updated",
        "category": "Staff & Admin",
        "description": "Informs a staff member when an Administrator updates their role, department, or profile fields.",
        "trigger": "Admin -> Edit Staff Account",
        "can_disable": True,
        "has_cta": False,
        "variables": ["staff_name"],
        "sample_context": {
            "staff_name": "Dr. A. Ramanathan",
        },
        "defaults": {
            "enabled": True,
            "subject": "Account Profile Updated",
            "title": "Your Institutional Profile has been Updated",
            "intro": "Your institutional profile has been recently updated by the administrator. Please review the changes below:",
            "notice": "",
            "cta_label": "",
        },
    },
    {
        "id": "password_reset_admin",
        "name": "Admin Password Reset Notice",
        "category": "Security & Auth",
        "description": "Sent to staff when an Admin resets their password and requires a fresh password setup.",
        "trigger": "Admin -> Staff Actions -> Reset Password",
        "can_disable": True,
        "has_cta": True,
        "variables": ["staff_name", "staff_email"],
        "sample_context": {
            "staff_name": "Dr. A. Ramanathan",
            "staff_email": "ramanathan@nandhaengg.org",
        },
        "defaults": {
            "enabled": True,
            "subject": "Account Password Reset (Action Required)",
            "title": "Administrative Password Reset",
            "intro": "Your institutional account password has been reset by the system administrator.",
            "notice": "Mandatory Action Required: Please use the \"Forgot Password\" feature on the portal to securely set your new password. Your current sessions have been invalidated.",
            "cta_label": "Login to Reset Password",
        },
    },
    {
        "id": "password_changed",
        "name": "Password Changed Security Alert",
        "category": "Security & Auth",
        "description": "Security confirmation sent whenever an account password is changed or a temporary password is issued.",
        "trigger": "Account Password Change / Reset Confirmation",
        "can_disable": True,
        "has_cta": False,
        "variables": ["staff_name", "staff_email", "timestamp"],
        "sample_context": {
            "staff_name": "Dr. A. Ramanathan",
            "staff_email": "ramanathan@nandhaengg.org",
            "timestamp": "2026-12-19 11:30:00 IST",
        },
        "defaults": {
            "enabled": True,
            "subject": "Security Alert: Password Changed",
            "title": "Password Changed Successfully",
            "intro": "Your LeetCode Intelligence System password was updated.",
            "notice": "If you did not perform this action, please contact the system administrator immediately.",
            "cta_label": "",
        },
    },
    {
        "id": "forgot_password_otp",
        "name": "Password Recovery OTP",
        "category": "Security & Auth",
        "description": "6-digit verification code sent when a user requests password recovery.",
        "trigger": "Login -> Forgot Password OTP",
        "can_disable": False,
        "has_cta": False,
        "variables": ["otp", "staff_email"],
        "sample_context": {
            "otp": "482910",
            "staff_email": "ramanathan@nandhaengg.org",
        },
        "defaults": {
            "enabled": True,
            "subject": "Password Recovery OTP",
            "title": "Password Recovery OTP",
            "intro": "A password recovery request was initiated for your account. Use the following 6-digit One Time Password (OTP) to reset your password:",
            "notice": "This OTP is valid for 15 minutes. Do not share this code with anyone.",
            "cta_label": "",
        },
    },
    {
        "id": "student_created",
        "name": "Student Registration Welcome",
        "category": "Students & Mentorship",
        "description": "Sent to a student when their profile is registered in the institutional roster.",
        "trigger": "Student Added / Registered",
        "can_disable": True,
        "has_cta": False,
        "variables": ["student_name", "reg_no", "department", "year"],
        "sample_context": {
            "student_name": "Karthik S",
            "reg_no": "23CSR045",
            "department": "CSE",
            "year": "2023-2027",
        },
        "defaults": {
            "enabled": True,
            "subject": "Student Account Registered",
            "title": "Student Registration Successful",
            "intro": "Your student profile has been registered in the LeetCode Tracker System.",
            "notice": "",
            "cta_label": "",
        },
    },
    {
        "id": "student_updated",
        "name": "Student Record Updated",
        "category": "Students & Mentorship",
        "description": "Sent when a student's institutional details or LeetCode mapping are modified.",
        "trigger": "Admin / HOD -> Edit Student",
        "can_disable": True,
        "has_cta": False,
        "variables": ["recipient_name", "student_name", "reg_no"],
        "sample_context": {
            "recipient_name": "Karthik S",
            "student_name": "Karthik S",
            "reg_no": "23CSR045",
        },
        "defaults": {
            "enabled": True,
            "subject": "Student Record Updated: {student_name}",
            "title": "Student Record Updated",
            "intro": "The institutional record for student {student_name} ({reg_no}) has been updated.",
            "notice": "",
            "cta_label": "",
        },
    },
    {
        "id": "faculty_allocation",
        "name": "Faculty Mentorship Allocation",
        "category": "Students & Mentorship",
        "description": "Notifies a Faculty Mentor when students are newly assigned to their portfolio.",
        "trigger": "HOD / Admin -> Allocate Students to Mentor",
        "can_disable": True,
        "has_cta": True,
        "variables": ["faculty_name", "student_count"],
        "sample_context": {
            "faculty_name": "Prof. K. Divya",
            "student_count": "15",
        },
        "defaults": {
            "enabled": True,
            "subject": "Student Allocation Updated",
            "title": "New Student Mentorship Allocation",
            "intro": "{student_count} student(s) have been newly assigned to your mentoring portfolio.",
            "notice": "Please log in to the faculty portal to review your updated student list.",
            "cta_label": "View Portfolio",
        },
    },
    {
        "id": "faculty_unallocation",
        "name": "Faculty Mentorship Removal",
        "category": "Students & Mentorship",
        "description": "Notifies a Faculty Mentor when students are unassigned from their mentoring portfolio.",
        "trigger": "HOD / Admin -> Unassign Student",
        "can_disable": True,
        "has_cta": False,
        "variables": ["faculty_name", "student_count"],
        "sample_context": {
            "faculty_name": "Prof. K. Divya",
            "student_count": "2",
        },
        "defaults": {
            "enabled": True,
            "subject": "Student Mentorship Updated",
            "title": "Student Mentorship Removed",
            "intro": "{student_count} student(s) have been removed from your mentoring portfolio.",
            "notice": "",
            "cta_label": "",
        },
    },
    {
        "id": "contest_non_attendance",
        "name": "Weekly Contest Non-Attendance Notice",
        "category": "Contests & Reports",
        "description": "Sent to students marked absent after official Weekly Contest verification completes.",
        "trigger": "Weekly Contest -> Dispatch Non-Attendance Alerts",
        "can_disable": True,
        "has_cta": False,
        "variables": ["student_name", "contest_name", "contest_date", "start_time", "end_time", "leetcode_username"],
        "sample_context": {
            "student_name": "Karthik S",
            "contest_name": "Weekly Contest 523",
            "contest_date": "19.12.2026",
            "start_time": "08:00 AM",
            "end_time": "09:30 AM",
            "leetcode_username": "karthik_dev",
        },
        "defaults": {
            "enabled": True,
            "subject": "Weekly LeetCode Contest — Non-Attendance Notification",
            "title": "Contest Participation Verification",
            "intro": "The participation verification for the following official LeetCode Weekly Contest has been completed.",
            "notice": "If you were unable to participate in the contest, please contact your Account Coordinator, Faculty Coordinator, or Contest Proctor and provide the reason for your non-attendance. If you believe this status is incorrect, please contact the appropriate coordinator for verification.",
            "cta_label": "",
        },
    },
    {
        "id": "contest_reminder",
        "name": "Weekly Contest Status / Reminder",
        "category": "Contests & Reports",
        "description": "Manual contest status or reminder message sent to selected students from Weekly Contest Tracker.",
        "trigger": "Weekly Contest Tracker -> Send Contest Reminders",
        "can_disable": True,
        "has_cta": False,
        "variables": ["student_name", "reg_no", "contest_name", "contest_date", "status_display", "solved"],
        "sample_context": {
            "student_name": "Karthik S",
            "reg_no": "23CSR045",
            "contest_name": "Weekly Contest 523",
            "contest_date": "19.12.2026",
            "status_display": "Virtual Mode Completed",
            "solved": "2/4",
        },
        "defaults": {
            "enabled": True,
            "subject": "Weekly LeetCode Contest Reminder — {contest_name} | {student_name} ({reg_no})",
            "title": "Weekly LeetCode Contest Reminder",
            "intro": "This is an official update regarding your participation status in the weekly institutional coding contest.",
            "notice": "",
            "cta_label": "",
        },
    },
    {
        "id": "weekly_report_dispatch",
        "name": "Weekly & Contest Report Dispatch",
        "category": "Contests & Reports",
        "description": "Header, intro, and call-to-action button used when dispatching automated or manual Excel/PDF report bundles.",
        "trigger": "Reports -> Send Email / Sunday Auto-Dispatch",
        "can_disable": True,
        "has_cta": True,
        "variables": ["contest_name", "department"],
        "sample_context": {
            "contest_name": "Weekly Contest 523",
            "department": "All Departments",
        },
        "defaults": {
            "enabled": True,
            "subject": "{contest_name} — Official Institutional Performance Report",
            "title": "Official Weekly Contest Intelligence Report",
            "intro": "An official weekly LeetCode performance digest and analytics report has been generated.",
            "notice": "Contains comprehensive department performance matrices, score distributions, and contest validation sheets.",
            "cta_label": "Open Live Portal",
        },
    },
]

_CATALOG_BY_ID: Dict[str, Dict[str, Any]] = {item["id"]: item for item in EMAIL_TEMPLATE_CATALOG}


def invalidate_email_template_cache() -> None:
    global _CACHED_OVERRIDES, _OVERRIDES_EXPIRES_AT, _CACHED_BRANDING, _BRANDING_EXPIRES_AT
    with _CACHE_LOCK:
        _CACHED_OVERRIDES = None
        _OVERRIDES_EXPIRES_AT = 0.0
        _CACHED_BRANDING = None
        _BRANDING_EXPIRES_AT = 0.0


def _read_setting_json(key: str, db: Optional[Any] = None) -> Dict[str, Any]:
    close_db = False
    session = db
    try:
        if session is None:
            from backend.database import SessionLocal
            session = SessionLocal()
            close_db = True
        from backend.models import AdminSettingsModel
        row = session.query(AdminSettingsModel).filter(AdminSettingsModel.key == key).first()
        if row and row.value:
            parsed = json.loads(str(row.value))
            if isinstance(parsed, dict):
                return parsed
    except Exception as exc:
        logger.debug(f"[EMAIL_TEMPLATES] Could not read {key} from DB: {exc}")
    finally:
        if close_db and session is not None:
            try:
                session.close()
            except Exception:
                pass
    return {}


def _write_setting_json(key: str, payload: Dict[str, Any], db: Any) -> None:
    from backend.models import AdminSettingsModel
    serialized = json.dumps(payload, ensure_ascii=False)
    row = db.query(AdminSettingsModel).filter(AdminSettingsModel.key == key).first()
    if not row:
        db.add(AdminSettingsModel(key=key, value=serialized))
    else:
        setattr(row, "value", serialized)


def get_all_template_overrides(db: Optional[Any] = None) -> Dict[str, Dict[str, Any]]:
    global _CACHED_OVERRIDES, _OVERRIDES_EXPIRES_AT
    now_m = time.monotonic()
    if db is None:
        with _CACHE_LOCK:
            if _CACHED_OVERRIDES is not None and now_m < _OVERRIDES_EXPIRES_AT:
                return copy.deepcopy(_CACHED_OVERRIDES)
    loaded = _read_setting_json(EMAIL_TEMPLATES_SETTINGS_KEY, db=db)
    clean: Dict[str, Dict[str, Any]] = {}
    for tpl_id, val in loaded.items():
        if tpl_id in _CATALOG_BY_ID and isinstance(val, dict):
            clean[tpl_id] = val
    with _CACHE_LOCK:
        _CACHED_OVERRIDES = copy.deepcopy(clean)
        _OVERRIDES_EXPIRES_AT = time.monotonic() + _CACHE_TTL_SECONDS
    return clean


def get_email_branding(db: Optional[Any] = None) -> Dict[str, str]:
    global _CACHED_BRANDING, _BRANDING_EXPIRES_AT
    now_m = time.monotonic()
    if db is None:
        with _CACHE_LOCK:
            if _CACHED_BRANDING is not None and now_m < _BRANDING_EXPIRES_AT:
                return dict(_CACHED_BRANDING)
    loaded = _read_setting_json(EMAIL_BRANDING_SETTINGS_KEY, db=db)
    merged = dict(DEFAULT_EMAIL_BRANDING)
    for k, default_v in DEFAULT_EMAIL_BRANDING.items():
        raw = loaded.get(k)
        if isinstance(raw, str) and raw.strip():
            merged[k] = raw.strip()
        else:
            merged[k] = default_v
    with _CACHE_LOCK:
        _CACHED_BRANDING = dict(merged)
        _BRANDING_EXPIRES_AT = time.monotonic() + _CACHE_TTL_SECONDS
    return merged


def save_email_branding(updates: Dict[str, Any], db: Any) -> Dict[str, str]:
    global _CACHED_BRANDING, _BRANDING_EXPIRES_AT
    current = get_email_branding(db=db)
    for k in DEFAULT_EMAIL_BRANDING:
        if k in updates and isinstance(updates[k], str):
            val = updates[k].strip()
            current[k] = val if val else DEFAULT_EMAIL_BRANDING[k]
    _write_setting_json(EMAIL_BRANDING_SETTINGS_KEY, current, db)
    db.commit()
    with _CACHE_LOCK:
        _CACHED_BRANDING = dict(current)
        _BRANDING_EXPIRES_AT = time.monotonic() + _CACHE_TTL_SECONDS
    return current


def get_template_definition(template_id: str) -> Optional[Dict[str, Any]]:
    return _CATALOG_BY_ID.get(template_id)


def list_email_templates_with_state(db: Optional[Any] = None) -> List[Dict[str, Any]]:
    overrides = get_all_template_overrides(db=db)
    result: List[Dict[str, Any]] = []
    for entry in EMAIL_TEMPLATE_CATALOG:
        tid = entry["id"]
        defaults = dict(entry["defaults"])
        ov = overrides.get(tid, {})
        current = {
            "enabled": bool(ov.get("enabled", defaults["enabled"])) if entry.get("can_disable", True) else True,
            "subject": str(ov.get("subject") if ov.get("subject") is not None else defaults["subject"]),
            "title": str(ov.get("title") if ov.get("title") is not None else defaults["title"]),
            "intro": str(ov.get("intro") if ov.get("intro") is not None else defaults["intro"]),
            "notice": str(ov.get("notice") if ov.get("notice") is not None else defaults["notice"]),
            "cta_label": str(ov.get("cta_label") if ov.get("cta_label") is not None else defaults["cta_label"]),
        }
        is_customized = any(current[k] != defaults[k] for k in ("enabled", "subject", "title", "intro", "notice", "cta_label"))
        item = copy.deepcopy(entry)
        item["current"] = current
        item["is_customized"] = is_customized
        result.append(item)
    return result


def save_template_override(template_id: str, payload: Dict[str, Any], db: Any) -> Dict[str, Any]:
    global _CACHED_OVERRIDES, _OVERRIDES_EXPIRES_AT
    defn = _CATALOG_BY_ID.get(template_id)
    if not defn:
        raise ValueError(f"Unknown email template '{template_id}'.")
    overrides = get_all_template_overrides(db=db)
    defaults = defn["defaults"]
    updated: Dict[str, Any] = {}
    if defn.get("can_disable", True) and "enabled" in payload:
        updated["enabled"] = bool(payload["enabled"])
    else:
        updated["enabled"] = bool(overrides.get(template_id, {}).get("enabled", defaults["enabled"])) if defn.get("can_disable", True) else True

    for field in ("subject", "title", "intro", "notice", "cta_label"):
        if field in payload and payload[field] is not None:
            updated[field] = str(payload[field])
        else:
            updated[field] = str(overrides.get(template_id, {}).get(field, defaults[field]))

    overrides[template_id] = updated
    _write_setting_json(EMAIL_TEMPLATES_SETTINGS_KEY, overrides, db)
    db.commit()
    with _CACHE_LOCK:
        _CACHED_OVERRIDES = copy.deepcopy(overrides)
        _OVERRIDES_EXPIRES_AT = time.monotonic() + _CACHE_TTL_SECONDS
    return [t for t in list_email_templates_with_state(db=db) if t["id"] == template_id][0]


def reset_template_override(template_id: str, db: Any) -> Dict[str, Any]:
    global _CACHED_OVERRIDES, _OVERRIDES_EXPIRES_AT
    defn = _CATALOG_BY_ID.get(template_id)
    if not defn:
        raise ValueError(f"Unknown email template '{template_id}'.")
    overrides = get_all_template_overrides(db=db)
    if template_id in overrides:
        del overrides[template_id]
        _write_setting_json(EMAIL_TEMPLATES_SETTINGS_KEY, overrides, db)
        db.commit()
    with _CACHE_LOCK:
        _CACHED_OVERRIDES = copy.deepcopy(overrides)
        _OVERRIDES_EXPIRES_AT = time.monotonic() + _CACHE_TTL_SECONDS
    return [t for t in list_email_templates_with_state(db=db) if t["id"] == template_id][0]


def format_plain_text(template_str: str, context: Optional[Dict[str, Any]] = None) -> str:
    safe_ctx = _SafeFormatDict({k: ("" if v is None else str(v)) for k, v in (context or {}).items()})
    return str(template_str or "").format_map(safe_ctx)


def format_html_text(template_str: str, context: Optional[Dict[str, Any]] = None) -> str:
    escaped_ctx = _SafeFormatDict({
        k: html.escape("" if v is None else str(v), quote=True)
        for k, v in (context or {}).items()
    })
    raw = html.escape(str(template_str or ""), quote=False)
    # Restore placeholder braces escaped by html.escape (braces are untouched by html.escape)
    rendered = raw.format_map(escaped_ctx)
    return rendered.replace("\r\n", "\n").replace("\n", "<br/>")


def resolve_email_template(
    template_id: str,
    context: Optional[Dict[str, Any]] = None,
    db: Optional[Any] = None,
) -> Dict[str, Any]:
    """
    Resolves a template's current effective subject, title, intro (plain + html),
    notice (plain + html), cta_label, and enabled status using saved Admin overrides.
    """
    defn = _CATALOG_BY_ID.get(template_id)
    if not defn:
        raise ValueError(f"Unknown email template '{template_id}'.")
    overrides = get_all_template_overrides(db=db)
    ov = overrides.get(template_id, {})
    defaults = defn["defaults"]

    enabled = bool(ov.get("enabled", defaults["enabled"])) if defn.get("can_disable", True) else True
    raw_subject = str(ov.get("subject") if ov.get("subject") is not None else defaults["subject"])
    raw_title = str(ov.get("title") if ov.get("title") is not None else defaults["title"])
    raw_intro = str(ov.get("intro") if ov.get("intro") is not None else defaults["intro"])
    raw_notice = str(ov.get("notice") if ov.get("notice") is not None else defaults["notice"])
    raw_cta = str(ov.get("cta_label") if ov.get("cta_label") is not None else defaults["cta_label"])

    return {
        "id": template_id,
        "enabled": enabled,
        "is_customized": bool(ov) and any(
            ov.get(k, defaults[k]) != defaults[k]
            for k in ("enabled", "subject", "title", "intro", "notice", "cta_label")
        ),
        "subject": format_plain_text(raw_subject, context),
        "title": format_plain_text(raw_title, context),
        "intro_text": format_plain_text(raw_intro, context),
        "intro_html": format_html_text(raw_intro, context),
        "notice_text": format_plain_text(raw_notice, context),
        "notice_html": format_html_text(raw_notice, context),
        "cta_label": format_plain_text(raw_cta, context),
    }


def render_template_preview(
    template_id: str,
    draft: Optional[Dict[str, Any]] = None,
    db: Optional[Any] = None,
) -> Dict[str, str]:
    """
    Renders a full HTML email preview using either the saved template or unsaved editor draft values.
    """
    from backend.services.email_templates import generate_professional_template

    defn = _CATALOG_BY_ID.get(template_id)
    if not defn:
        raise ValueError(f"Unknown email template '{template_id}'.")

    ctx = dict(defn.get("sample_context") or {})
    resolved = resolve_email_template(template_id, context=ctx, db=db)

    if draft:
        subject_tpl = str(draft.get("subject", resolved["subject"]))
        title_tpl = str(draft.get("title", resolved["title"]))
        intro_tpl = str(draft.get("intro", resolved["intro_text"]))
        notice_tpl = str(draft.get("notice", resolved["notice_text"]))
        cta_tpl = str(draft.get("cta_label", resolved["cta_label"]))
        subject = format_plain_text(subject_tpl, ctx)
        title = format_plain_text(title_tpl, ctx)
        intro_html = format_html_text(intro_tpl, ctx)
        notice_html = format_html_text(notice_tpl, ctx)
        cta_label = format_plain_text(cta_tpl, ctx)
    else:
        subject = resolved["subject"]
        title = resolved["title"]
        intro_html = resolved["intro_html"]
        notice_html = resolved["notice_html"]
        cta_label = resolved["cta_label"]

    branding = get_email_branding(db=db)

    sample_rows = "".join(
        f'<tr><td>{html.escape(k.replace("_", " ").title())}</td><td>{html.escape(str(v))}</td></tr>'
        for k, v in ctx.items()
    )
    table_html = (
        f'<table class="data-table" role="presentation" border="0" cellpadding="0" cellspacing="0" style="width:100%; margin: 16px 0;">{sample_rows}</table>'
        if sample_rows else ""
    )
    notice_block = (
        f'<div class="security-notice">{notice_html}</div>'
        if notice_html.strip() else ""
    )
    content = f"""
    <p style="margin-top: 0;">Dear {html.escape(str(ctx.get('staff_name') or ctx.get('student_name') or ctx.get('faculty_name') or ctx.get('manager_name') or 'User'))},</p>
    <p style="line-height: 1.6; color: #334155;">{intro_html}</p>
    {table_html}
    {notice_block}
    <p style="margin-top: 20px; margin-bottom: 2px; font-weight: 700; color: #0f172a;">{html.escape(branding['signature_name'])}</p>
    <p style="margin-top: 0; font-size: 13px; color: #64748b;">{html.escape(branding['signature_org'])}</p>
    """

    portal_url = f"{settings.FRONTEND_ORIGIN}/"
    action_btn = None
    fallback = None
    if defn.get("has_cta") and cta_label.strip():
        action_btn = (
            f'<a href="{portal_url}" class="btn" target="_blank" '
            f'style="display:inline-block;background-color:#2563eb;color:#ffffff !important;'
            f'text-decoration:none;padding:13px 26px;border-radius:6px;font-weight:bold;font-size:15px;">'
            f'{html.escape(cta_label)}</a>'
        )
        fallback = portal_url

    html_doc = generate_professional_template(title, content, action_button=action_btn, fallback_url=fallback)
    # Replace cid logo in browser iframe preview with clean inline badge fallback so image isn't broken in <iframe srcDoc>
    html_doc = html_doc.replace('src="cid:nec_logo.png"', 'src="https://raw.githubusercontent.com/nanthishvaran17/Leetcodeurl-s/main/docs/assets/nec_25_years_logo.png"')
    return {
        "subject": subject,
        "title": title,
        "html": html_doc,
    }
