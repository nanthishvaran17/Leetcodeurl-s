import datetime
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func
from sqlalchemy.orm import Session
from typing import List, Optional, Dict, Any
from pydantic import BaseModel

from backend.database import get_db
from backend.models import ReportEmailRecipient, EmailDispatchLog, User
from backend.security import require_security_access
from backend.services.authorization_service import (
    _GLOBAL_ACCESS_ROLES,
    _HOD_ROLES,
    _STAFF_ROLES,
    _normalize_role,
    resolve_user_report_department_scope,
)
from backend.services.contest_performance_service import matches_dept
from backend.services.email_service import (
    queue_weekly_report_dispatches,
    send_manual_report_email,
    _trigger_email_queue_worker
)
from backend.services.email_templates import generate_professional_template

_ADMIN_EMAIL_ROLES = [
    "admin", "administrator", "super admin", "super_admin",
    "principal", "management", "director", "executive"
]
_EMAIL_OPERATIONS_ROLES = _ADMIN_EMAIL_ROLES + sorted(_HOD_ROLES | _STAFF_ROLES)

router = APIRouter(
    prefix="/api/email", 
    tags=["Automated Report Email Delivery"],
    dependencies=[Depends(require_security_access(
        resource_name="Automated Email Operations",
        required_roles=_EMAIL_OPERATIONS_ROLES
    ))]
)


def _classify_email_user(user: User) -> str:
    """Returns 'ADMIN', 'HOD', or 'STAFF' for email route scoping."""
    r = _normalize_role(user)
    if r in _GLOBAL_ACCESS_ROLES:
        return "ADMIN"
    if r in _HOD_ROLES:
        return "HOD"
    return "STAFF"


def _get_hod_allowed_emails(db: Session, current_user: User) -> set[str]:
    """Returns lowercase emails an HOD is authorized to view/dispatch to (self + dept contacts)."""
    allowed: set[str] = set()
    u_email = (getattr(current_user, "email", None) or "").strip().lower()
    if u_email:
        allowed.add(u_email)
    _, dept_codes = resolve_user_report_department_scope(db, current_user)
    if not dept_codes:
        return allowed
    for rec in db.query(ReportEmailRecipient).all():
        rec_dept = (rec.department or "").strip().upper()
        if rec_dept and rec_dept != "ALL" and any(matches_dept(rec_dept, "", c) for c in dept_codes):
            if rec.email:
                allowed.add(rec.email.strip().lower())
    return allowed

class RecipientCreateSchema(BaseModel):
    name: str
    email: str
    role: str = "HOD" # MANAGEMENT, HOD, DEPARTMENT_COORDINATOR, ADMIN
    department: Optional[str] = "ALL"
    receive_weekly_reports: bool = True
    receive_hod_reports: bool = True
    receive_error_reports: bool = True

class ManualSendSchema(BaseModel):
    session_id: Optional[int] = None
    recipient_emails: List[str]
    dept: Optional[str] = "ALL"
    year: Optional[str] = "ALL"
    attendance: Optional[str] = "ALL"
    custom_message: Optional[str] = None
    is_safe_test: Optional[bool] = False

class TestEmailSchema(BaseModel):
    recipient: str

class CheckDuplicateSchema(BaseModel):
    recipient_emails: List[str]
    session_id: Optional[int] = None



@router.get("/provider-diagnostics")
def get_email_provider_diagnostics(
    _admin_user: User = Depends(require_security_access(
        resource_name="Email Provider Diagnostics",
        required_roles=_ADMIN_EMAIL_ROLES
    ))
):
    """
    Returns active email provider configuration, connectivity status, and health metrics.
    """
    from backend.services.email_service import get_active_email_provider
    provider_info = get_active_email_provider()
    return {
        "status": "healthy" if provider_info["configured"] else "unconfigured",
        "active_provider": provider_info["provider"],
        "transport": provider_info["transport"],
        "is_configured": provider_info["configured"],
        "sender_email": provider_info["sender"],
        "timeout_seconds": provider_info["timeout_seconds"],
        "max_retries": provider_info["max_retries"],
        "timestamp_ist": datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=5, minutes=30))).isoformat()
    }


@router.post("/test")
def send_provider_test_email(
    payload: TestEmailSchema,
    _admin_user: User = Depends(require_security_access(
        resource_name="Email Provider Test Dispatch",
        required_roles=_ADMIN_EMAIL_ROLES
    ))
):
    """
    Sends a test email via the active email provider (Brevo API or SMTP) without attachments.
    Tests credential validity and network connectivity.
    """
    from backend.services.email_service import send_email, get_active_email_provider

    if not payload.recipient or "@" not in payload.recipient:
        raise HTTPException(status_code=400, detail="Invalid test email recipient address.")

    provider_info = get_active_email_provider()
    provider_labels = {
        "APPS_SCRIPT_GMAIL": "Google Apps Script Gmail Relay (Lifetime Free HTTPS)",
        "RESEND_API": "Resend Official API (Port 443 HTTPS)",
        "BREVO_API": "Brevo Official API (Port 443 HTTPS)",
        "GMAIL_SMTP": "Gmail SMTP",
    }
    provider_name = provider_labels.get(provider_info["provider"], provider_info["provider"])

    subject = f"Nandha Engineering College — Email Provider Test ({provider_info['provider']})"
    title = "Email Delivery Verification"
    content = f"""
    <p style="margin-top: 0;">This is a verified test dispatch from the <strong>Nandha Engineering College LeetCode system</strong>.</p>
    <p style="color: #16a34a; font-weight: bold;">Active Provider: {provider_name} verified successfully!</p>
    
    <table class="data-table" role="presentation" border="0" cellpadding="0" cellspacing="0" style="width:100%;">
        <tr>
            <td>Timeout</td>
            <td>{provider_info['timeout_seconds']}s</td>
        </tr>
        <tr>
            <td>Max Retries</td>
            <td>{provider_info['max_retries']}</td>
        </tr>
    </table>
    """

    body_html = generate_professional_template(title, content)

    success, err_msg = send_email(payload.recipient, subject, body_html)

    if success:
        return {"success": True, "message": f"{provider_name} TEST SUCCESS", "provider": provider_info["provider"]}
    else:
        return {"success": False, "message": f"{provider_name} TEST FAILED", "error": err_msg or "Unknown email delivery error.", "provider": provider_info["provider"]}


@router.get("/recipients")
def get_report_email_recipients(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_security_access(
        resource_name="Email Recipients View",
        required_roles=_EMAIL_OPERATIONS_ROLES
    ))
):
    """
    Returns configured report email recipients strictly scoped by caller role.
    - Admin/Principal/Management: all configured recipients.
    - HOD: own institutional email + configured recipients in their department only.
    - Staff/Faculty/Mentor: strictly their own account email only.
    """
    tier = _classify_email_user(current_user)
    u_email = (getattr(current_user, "email", None) or "").strip().lower()

    if tier == "STAFF":
        if not u_email or "@" not in u_email:
            return []
        _, dept_codes = resolve_user_report_department_scope(db, current_user)
        dept_label = dept_codes[0] if dept_codes else (
            getattr(getattr(current_user, "department", None), "code", None)
            or getattr(getattr(current_user, "department", None), "name", None)
            or "STAFF"
        )
        return [{
            "id": int(getattr(current_user, "id", 0) or 0),
            "name": getattr(current_user, "full_name", None) or getattr(current_user, "username", None) or "Faculty Mentor",
            "email": u_email,
            "role": "STAFF_SELF",
            "department": dept_label,
            "is_active": True,
            "receive_weekly_reports": True,
            "receive_hod_reports": False,
            "receive_error_reports": False,
            "created_at": None
        }]

    recipients = db.query(ReportEmailRecipient).order_by(ReportEmailRecipient.id.asc()).all()
    if tier == "HOD":
        _, dept_codes = resolve_user_report_department_scope(db, current_user)
        scoped = []
        seen_emails: set[str] = set()
        for r in recipients:
            r_email = (r.email or "").strip().lower()
            r_dept = (r.department or "").strip().upper()
            in_dept = bool(r_dept and r_dept != "ALL" and dept_codes and any(matches_dept(r_dept, "", c) for c in dept_codes))
            is_self = bool(u_email and r_email == u_email)
            if in_dept or is_self:
                seen_emails.add(r_email)
                scoped.append(r)
        result = [{
            "id": r.id,
            "name": r.name,
            "email": r.email,
            "role": r.role,
            "department": r.department,
            "is_active": r.is_active,
            "receive_weekly_reports": r.receive_weekly_reports,
            "receive_hod_reports": r.receive_hod_reports,
            "receive_error_reports": r.receive_error_reports,
            "created_at": r.created_at.isoformat() if r.created_at else None
        } for r in scoped]
        if u_email and "@" in u_email and u_email not in seen_emails:
            result.insert(0, {
                "id": int(getattr(current_user, "id", 0) or 0),
                "name": getattr(current_user, "full_name", None) or getattr(current_user, "username", None) or "Department HOD",
                "email": u_email,
                "role": "HOD",
                "department": dept_codes[0] if dept_codes else "DEPARTMENT",
                "is_active": True,
                "receive_weekly_reports": True,
                "receive_hod_reports": True,
                "receive_error_reports": False,
                "created_at": None
            })
        return result

    return [{
        "id": r.id,
        "name": r.name,
        "email": r.email,
        "role": r.role,
        "department": r.department,
        "is_active": r.is_active,
        "receive_weekly_reports": r.receive_weekly_reports,
        "receive_hod_reports": r.receive_hod_reports,
        "receive_error_reports": r.receive_error_reports,
        "created_at": r.created_at.isoformat() if r.created_at else None
    } for r in recipients]


@router.post("/recipients")
def create_report_email_recipient(
    payload: RecipientCreateSchema,
    db: Session = Depends(get_db),
    _admin_user: User = Depends(require_security_access(
        resource_name="Create Email Recipient",
        required_roles=_ADMIN_EMAIL_ROLES
    ))
):
    """
    Creates a new recipient contact for institutional report emails.
    """
    clean_email = payload.email.strip().lower()
    clean_name = payload.name.strip()
    if not clean_email or "@" not in clean_email or "." not in clean_email:
        raise HTTPException(status_code=400, detail="Invalid email address format.")
    if not clean_name:
        raise HTTPException(status_code=400, detail="Recipient full name is required.")

    existing = db.query(ReportEmailRecipient).filter(ReportEmailRecipient.email.ilike(clean_email)).first()
    if existing:
        raise HTTPException(status_code=400, detail=f"Recipient with email '{clean_email}' already exists.")

    new_rec = ReportEmailRecipient(
        name=clean_name,
        email=clean_email,
        role=payload.role.strip().upper(),
        department=payload.department.strip() if payload.department else "ALL",
        receive_weekly_reports=payload.receive_weekly_reports,
        receive_hod_reports=payload.receive_hod_reports,
        receive_error_reports=payload.receive_error_reports
    )
    db.add(new_rec)
    db.commit()
    db.refresh(new_rec)
    return {"status": "success", "id": new_rec.id, "email": new_rec.email}


@router.put("/recipients/{recipient_id}")
def update_report_email_recipient(
    recipient_id: int,
    payload: RecipientCreateSchema,
    db: Session = Depends(get_db),
    _admin_user: User = Depends(require_security_access(
        resource_name="Update Email Recipient",
        required_roles=_ADMIN_EMAIL_ROLES
    ))
):
    """
    Updates an existing recipient configuration.
    """
    rec = db.query(ReportEmailRecipient).filter(ReportEmailRecipient.id == recipient_id).first()
    if not rec:
        raise HTTPException(status_code=404, detail="Recipient not found")

    clean_email = payload.email.strip().lower()
    clean_name = payload.name.strip()
    if not clean_email or "@" not in clean_email or "." not in clean_email:
        raise HTTPException(status_code=400, detail="Invalid email address format.")
    if not clean_name:
        raise HTTPException(status_code=400, detail="Recipient full name is required.")

    if clean_email != rec.email.lower():
        existing = db.query(ReportEmailRecipient).filter(
            ReportEmailRecipient.email.ilike(clean_email),
            ReportEmailRecipient.id != recipient_id
        ).first()
        if existing:
            raise HTTPException(status_code=400, detail=f"Recipient with email '{clean_email}' already exists.")

    rec.name = clean_name
    rec.email = clean_email
    rec.role = payload.role.strip().upper()
    rec.department = payload.department.strip() if payload.department else "ALL"
    rec.receive_weekly_reports = payload.receive_weekly_reports
    rec.receive_hod_reports = payload.receive_hod_reports
    rec.receive_error_reports = payload.receive_error_reports
    db.commit()
    return {"status": "success", "id": rec.id}


@router.patch("/recipients/{recipient_id}/status")
def toggle_report_email_recipient_status(
    recipient_id: int,
    payload: Dict[str, Any],
    db: Session = Depends(get_db),
    _admin_user: User = Depends(require_security_access(
        resource_name="Toggle Email Recipient Status",
        required_roles=_ADMIN_EMAIL_ROLES
    ))
):
    """
    Toggles active/inactive status of a recipient contact.
    """
    rec = db.query(ReportEmailRecipient).filter(ReportEmailRecipient.id == recipient_id).first()
    if not rec:
        raise HTTPException(status_code=404, detail="Recipient not found")

    if "active" in payload:
        rec.is_active = bool(payload["active"])
    elif "is_active" in payload:
        rec.is_active = bool(payload["is_active"])
    else:
        rec.is_active = not rec.is_active

    db.commit()
    return {"status": "success", "id": rec.id, "is_active": rec.is_active}


@router.delete("/recipients/{recipient_id}")
def delete_report_email_recipient(
    recipient_id: int,
    db: Session = Depends(get_db),
    _admin_user: User = Depends(require_security_access(
        resource_name="Delete Email Recipient",
        required_roles=_ADMIN_EMAIL_ROLES
    ))
):
    """
    Deletes a recipient contact.
    """
    rec = db.query(ReportEmailRecipient).filter(ReportEmailRecipient.id == recipient_id).first()
    if not rec:
        raise HTTPException(status_code=404, detail="Recipient not found")

    db.delete(rec)
    db.commit()
    return {"status": "success", "message": "Recipient deleted"}


@router.post("/trigger-weekly")
def trigger_automated_weekly_email_dispatch(
    session_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
    _admin_user: User = Depends(require_security_access(
        resource_name="Trigger Weekly Email Dispatch",
        required_roles=_ADMIN_EMAIL_ROLES
    ))
):
    """
    Triggers automated weekly contest performance report dispatch to all active recipients.
    """
    from backend.models import WeeklySession
    if not session_id:
        sess = db.query(WeeklySession).filter(WeeklySession.status == "FINALIZED").order_by(WeeklySession.id.desc()).first()
        if not sess:
            sess = db.query(WeeklySession).order_by(WeeklySession.id.desc()).first()
        session_id = sess.id if sess else None

    if not session_id:
        raise HTTPException(status_code=404, detail="No weekly session available for report email dispatch.")

    res = queue_weekly_report_dispatches(db, session_id=session_id)
    return res


@router.post("/check-duplicate")
def check_duplicate_report_email(
    payload: CheckDuplicateSchema,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_security_access(
        resource_name="Check Duplicate Email Dispatch",
        required_roles=_EMAIL_OPERATIONS_ROLES
    ))
):
    """
    Checks if an identical report has already been successfully delivered to any of the selected recipients.
    Staff users may only check their own email; HODs may only check their own email or department recipients.
    """
    tier = _classify_email_user(current_user)
    u_email = (getattr(current_user, "email", None) or "").strip().lower()
    if tier == "STAFF":
        for e in payload.recipient_emails:
            if not u_email or e.strip().lower() != u_email:
                raise HTTPException(status_code=403, detail="Staff accounts may only dispatch scoped reports to their own institutional email.")
    elif tier == "HOD":
        allowed = _get_hod_allowed_emails(db, current_user)
        for e in payload.recipient_emails:
            if e.strip().lower() not in allowed:
                raise HTTPException(status_code=403, detail="HOD accounts may only check or dispatch reports to recipients within their authorized department.")

    duplicates = []
    for email in payload.recipient_emails:
        clean_email = email.strip().lower()
        query = db.query(EmailDispatchLog).filter(
            EmailDispatchLog.recipient.ilike(clean_email),
            EmailDispatchLog.status == "SENT"
        )
        if payload.session_id:
            query = query.filter(EmailDispatchLog.session_id == payload.session_id)
        log = query.order_by(EmailDispatchLog.id.desc()).first()

        if log:
            duplicates.append({
                "recipient": log.recipient,
                "sent_at": log.sent_at.isoformat() if log.sent_at else log.created_at.isoformat(),
                "email_id": log.email_id,
                "subject": log.subject,
                "session_id": log.session_id,
                "dispatch_type": getattr(log, 'dispatch_type', 'MANUAL') or 'MANUAL'
            })

    return {
        "has_duplicates": len(duplicates) > 0,
        "duplicate_count": len(duplicates),
        "duplicates": duplicates
    }


@router.get("/logs")
def get_email_delivery_logs(
    limit: int = Query(100, ge=1, le=500),
    status: Optional[str] = None,
    dispatch_type: Optional[str] = None,
    recipient: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_security_access(
        resource_name="Email Delivery Audit Logs",
        required_roles=_EMAIL_OPERATIONS_ROLES
    ))
):
    """
    Retrieves email delivery audit logs scoped by caller role:
    - Admin/Principal/Management: all logs.
    - HOD: logs sent to self or authorized department recipients.
    - Staff: strictly logs sent to their own email.
    """
    tier = _classify_email_user(current_user)
    u_email = (getattr(current_user, "email", None) or "").strip().lower()

    query = db.query(EmailDispatchLog)
    if tier == "STAFF":
        if not u_email:
            return []
        query = query.filter(func.lower(EmailDispatchLog.recipient) == u_email)
    elif tier == "HOD":
        allowed = _get_hod_allowed_emails(db, current_user)
        if not allowed:
            return []
        query = query.filter(func.lower(EmailDispatchLog.recipient).in_(list(allowed)))

    if status and status.upper() != "ALL":
        query = query.filter(EmailDispatchLog.status == status.upper())
    if dispatch_type and dispatch_type.upper() != "ALL":
        query = query.filter(EmailDispatchLog.dispatch_type == dispatch_type.upper())
    if recipient and recipient.strip():
        query = query.filter(EmailDispatchLog.recipient.ilike(f"%{recipient.strip()}%"))

    logs = query.order_by(EmailDispatchLog.id.desc()).limit(limit).all()
    return [{
        "id": l.id,
        "email_id": l.email_id,
        "report_id": l.report_id,
        "session_id": l.session_id,
        "recipient": l.recipient,
        "role": l.role,
        "subject": l.subject,
        "dispatch_type": getattr(l, 'dispatch_type', 'AUTOMATED') or 'AUTOMATED',
        "provider": getattr(l, 'provider', 'BREVO_API') or 'BREVO_API',
        "status": l.status,
        "attachment_count": l.attachment_count,
        "total_attachment_bytes": getattr(l, 'total_attachment_bytes', 0) or 0,
        "error_message": l.error_message,
        "retry_count": l.retry_count,
        "idempotency_key": l.idempotency_key,
        "sent_at": l.sent_at.isoformat() if l.sent_at else None,
        "created_at": l.created_at.isoformat() if l.created_at else None
    } for l in logs]


@router.post("/send-manual")
def trigger_manual_report_email(
    payload: ManualSendSchema,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_security_access(
        resource_name="Manual Report Email Dispatch",
        required_roles=_EMAIL_OPERATIONS_ROLES
    ))
):
    """
    Triggers manual email dispatch to authorized recipient emails with RBAC-scoped Excel/PDF/Word attachments.
    """
    if not payload.recipient_emails:
        raise HTTPException(status_code=400, detail="At least one recipient email must be specified.")

    tier = _classify_email_user(current_user)
    u_email = (getattr(current_user, "email", None) or "").strip().lower()
    cleaned_emails = [str(e).strip() for e in payload.recipient_emails if str(e).strip()]

    if tier == "STAFF":
        if not u_email or "@" not in u_email:
            raise HTTPException(status_code=400, detail="Your account does not have a configured institutional email address.")
        if any(e.lower() != u_email for e in cleaned_emails):
            raise HTTPException(status_code=403, detail="Staff accounts may only dispatch scoped mentoring reports to their own institutional email.")
        cleaned_emails = [u_email]
    elif tier == "HOD":
        allowed = _get_hod_allowed_emails(db, current_user)
        if any(e.lower() not in allowed for e in cleaned_emails):
            raise HTTPException(status_code=403, detail="HOD accounts may only dispatch reports to themselves or authorized recipients in their department.")

    res = send_manual_report_email(
        db,
        session_id=payload.session_id,
        recipient_emails=cleaned_emails,
        dept=payload.dept or "ALL",
        year=payload.year or "ALL",
        attendance=payload.attendance or "ALL",
        custom_message=payload.custom_message,
        is_safe_test=bool(payload.is_safe_test),
        current_user=current_user,
    )
    return res


@router.post("/retry/{log_id}")
def retry_failed_email_dispatch(
    log_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_security_access(
        resource_name="Retry Failed Email Dispatch",
        required_roles=_EMAIL_OPERATIONS_ROLES
    ))
):
    """
    Retries a failed email dispatch item (scoped to authorized recipients for Staff/HOD).
    """
    log = db.query(EmailDispatchLog).filter(EmailDispatchLog.id == log_id).first()
    if not log:
        raise HTTPException(status_code=404, detail="Email log item not found")

    tier = _classify_email_user(current_user)
    rec_lower = (log.recipient or "").strip().lower()
    if tier == "STAFF":
        u_email = (getattr(current_user, "email", None) or "").strip().lower()
        if not u_email or rec_lower != u_email:
            raise HTTPException(status_code=403, detail="You may only retry failed email dispatches addressed to your own account.")
    elif tier == "HOD":
        allowed = _get_hod_allowed_emails(db, current_user)
        if rec_lower not in allowed:
            raise HTTPException(status_code=403, detail="You may only retry email dispatches for your department recipients.")

    # If error is a permanent 550 recipient refusal, do NOT auto retry
    if log.error_message and ("5.1.10" in log.error_message or "550" in log.error_message or "RecipientNotFound" in log.error_message):
        raise HTTPException(
            status_code=400,
            detail="Cannot retry: Recipient was permanently rejected by destination mail server (550 5.1.10 RecipientNotFound). Please update recipient email first."
        )

    log.status = "RETRYING"
    log.error_message = None
    db.commit()

    _trigger_email_queue_worker()

    return {"status": "success", "message": f"Queued retry attempt for log id {log_id}"}


@router.get("/delivery-diagnostics")
def get_email_delivery_diagnostics(
    _admin_user: User = Depends(require_security_access(
        resource_name="Email Delivery Diagnostics",
        required_roles=_ADMIN_EMAIL_ROLES
    ))
):
    """
    Returns email delivery diagnostics telemetry (Recipient, SMTP Server, SMTP Response, Delivery Status, Timestamp, Error Code).
    """
    from backend.services.email_service import get_delivery_diagnostics
    diagnostics = get_delivery_diagnostics()
    return {
        "status": "success",
        "total_records": len(diagnostics),
        "diagnostics": diagnostics
    }

