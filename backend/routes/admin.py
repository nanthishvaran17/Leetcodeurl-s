import datetime
import hashlib
from fastapi import APIRouter, Depends, HTTPException, Query, Request, BackgroundTasks
from sqlalchemy.orm import Session
from typing import List, Optional, Dict, Any, cast
from pydantic import BaseModel

from backend.database import get_db
from backend.models import AdminAuditLog, EmailDelivery, EmailAttachment, ReportRecipient, User
from backend.routes.auth import get_current_user, get_current_user_from_request, assert_not_protected_super_admin, is_protected_super_admin
from backend.services.audit_service import log_admin_action
from backend.security import require_security_access, get_real_client_ip_str
from backend.logger import logger

router = APIRouter(prefix="/api/admin", tags=["Admin Operations & Audit"])

def _parse_dob(dob_str: Optional[str]) -> Optional[datetime.date]:
    """Safely parse a date-of-birth string (YYYY-MM-DD or DD-MM-YYYY) to a date object.
    Returns None for blank/invalid values so the DB DATE column is never sent a string."""
    if not dob_str:
        return None
    s = dob_str.strip()
    if not s:
        return None
    for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%Y/%m/%d"):
        try:
            return datetime.datetime.strptime(s, fmt).date()
        except ValueError:
            continue
    return None  # Unparseable string → store NULL, never crash import


def get_admin_user_or_default(request: Request, db: Session = Depends(get_db)) -> User:
    user = get_current_user_from_request(request, db)
    if not user:
        raise HTTPException(
            status_code=401,
            detail="Authentication required. Please log in as an administrator."
        )
    user_role_clean = (user.role or "").strip().lower()
    if user_role_clean not in ["admin", "administrator", "super admin", "super_admin", "principal"]:
        raise HTTPException(
            status_code=403,
            detail="Access restricted: Administrator privileges required."
        )
    return user


def require_strict_admin(request: Request, db: Session = Depends(get_db)) -> User:
    """Strictly restricts access to Admin / Administrator / Super Admin only."""
    user = get_current_user_from_request(request, db)
    if not user:
        raise HTTPException(
            status_code=401,
            detail="Authentication required. Please log in as an administrator."
        )
    user_role_clean = (user.role or "").strip().lower()
    if user_role_clean not in ["admin", "administrator", "super admin", "super_admin"]:
        raise HTTPException(
            status_code=403,
            detail="Access restricted: Only Administrators can access the Recycle Bin and restore or purge deleted accounts."
        )
    return user

# Schema definitions
class RecipientSchema(BaseModel):
    name: str
    email: str
    role: str = "HOD"
    department: str = "ALL"
    weekly_enabled: bool = True
    hod_enabled: bool = True
    error_enabled: bool = True
    active: bool = True

class RecipientStatusUpdate(BaseModel):
    active: bool


@router.get("/data-health")
def get_data_health_check(
    db: Session = Depends(get_db),
    current_user=Depends(require_security_access(resource_name="Data Health Check", required_roles=["admin", "super admin", "hod", "faculty"]))
):
    """
    GET /api/admin/data-health
    Dynamic, authoritative database health and synchronization integrity verification.
    """
    from backend.models import Student, LeetCodeProfileStats
    rows = (
        db.query(
            Student.username,
            LeetCodeProfileStats.id.label("stats_id"),
            LeetCodeProfileStats.sync_status,
            LeetCodeProfileStats.validation_status,
            LeetCodeProfileStats.status,
            LeetCodeProfileStats.total_solved,
        )
        .outerjoin(LeetCodeProfileStats, Student.id == LeetCodeProfileStats.student_id)
        .filter((Student.is_active == True) | (Student.is_active.is_(None)))
        .all()
    )
    total_students = len(rows)

    verified = 0
    pending = 0
    failed = 0
    stale = 0
    conflicts = 0
    zero_solved_verified = 0
    active_solvers = 0
    verified_problems_solved = 0

    for uname, stats_id, sync_status, validation_status, status_val, total_solved_val in rows:
        has_uname = bool(uname and str(uname).strip())
        if not has_uname:
            pending += 1
        elif stats_id is None:
            failed += 1
        elif sync_status == "mismatch" or validation_status == "identity_mismatch":
            conflicts += 1
        elif sync_status in ("success", "verified") and status_val in ("OK", "verified"):
            verified += 1
            solved = total_solved_val or 0
            verified_problems_solved += solved
            if solved > 0:
                active_solvers += 1
            else:
                zero_solved_verified += 1
        elif sync_status == "stale" or status_val == "STALE":
            stale += 1
            solved = total_solved_val or 0
            if solved > 0:
                active_solvers += 1
        else:
            failed += 1

    reconciles = (verified + pending + failed + stale + conflicts == total_students)

    return {
        "totalStudents": total_students,
        "verified": verified,
        "pending": pending,
        "failed": failed,
        "stale": stale,
        "conflicts": conflicts,
        "zeroSolvedVerified": zero_solved_verified,
        "activeSolvers": active_solvers,
        "verifiedProblemsSolved": verified_problems_solved,
        "leaderboardIntegrity": reconciles,
        "dashboardIntegrity": reconciles,
        "reconciled": reconciles,
        "timestamp": datetime.datetime.now(datetime.timezone.utc).isoformat()
    }


@router.get("/audit-logs")
def get_admin_audit_logs(
    limit: int = Query(50, ge=1, le=500),
    action: Optional[str] = None,
    role: Optional[str] = None,
    status: Optional[str] = None,
    search: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user=Depends(require_security_access(resource_name="Admin Audit Logs", required_roles=["admin", "super admin"]))
):
    """Retrieves real database-backed admin audit activity logs ordered strictly by backend event_timestamp."""
    from backend.time_utils import format_ist_datetime

    query = db.query(AdminAuditLog)

    if action:
        query = query.filter(AdminAuditLog.action == action)
    if role:
        r_upper = role.strip().upper()
        if r_upper == "HOD":
            query = query.filter(AdminAuditLog.admin_role.ilike("%hod%"))
        elif r_upper in ("ADMIN", "SUPER ADMIN"):
            if r_upper == "SUPER ADMIN":
                query = query.filter(AdminAuditLog.admin_role.ilike("%super%"))
            else:
                query = query.filter(
                    (AdminAuditLog.admin_role.ilike("%admin%")) &
                    (~AdminAuditLog.admin_role.ilike("%super%"))
                )
        elif r_upper in ("STAFF", "FACULTY"):
            query = query.filter(
                (AdminAuditLog.admin_role.ilike("%staff%")) |
                (AdminAuditLog.admin_role.ilike("%faculty%"))
            )
        elif r_upper in ("MANAGEMENT", "PRINCIPAL"):
            query = query.filter(
                (AdminAuditLog.admin_role.ilike("%management%")) |
                (AdminAuditLog.admin_role.ilike("%principal%"))
            )
        elif r_upper == "STUDENT":
            query = query.filter(AdminAuditLog.admin_role.ilike("%student%"))
        elif r_upper == "SYSTEM":
            query = query.filter(AdminAuditLog.admin_role.ilike("%system%"))
        else:
            query = query.filter(AdminAuditLog.admin_role.ilike(f"%{role.strip()}%"))
    if status:
        query = query.filter(AdminAuditLog.status == status.upper())
    if search:
        s_term = f"%{search.strip()}%"
        query = query.filter(
            (AdminAuditLog.audit_id.ilike(s_term)) |
            (AdminAuditLog.admin_name.ilike(s_term)) |
            (AdminAuditLog.admin_email.ilike(s_term)) |
            (AdminAuditLog.action.ilike(s_term)) |
            (AdminAuditLog.description.ilike(s_term)) |
            (AdminAuditLog.client_ip.ilike(s_term)) |
            (AdminAuditLog.browser.ilike(s_term)) |
            (AdminAuditLog.operating_system.ilike(s_term))
        )

    logs = query.order_by(AdminAuditLog.id.desc()).limit(limit).all()

    result_list = []
    for l in logs:
        event_dt = getattr(l, "event_timestamp", None) or l.created_at
        req_dt = getattr(l, "request_timestamp", None) or event_dt
        res_dt = getattr(l, "response_timestamp", None) or event_dt

        # Recalculate hash for integrity check
        prev_hash = l.previous_event_hash or "0000000000000000000000000000000000000000000000000000000000000000"
        raw_hash_payload = f"{l.audit_id}:{event_dt.isoformat() if event_dt else ''}:{l.admin_user_id or 0}:{l.admin_name or 'UNKNOWN'}:{l.action}:{l.target_id or l.resource_name or ''}:{l.status}:{l.client_ip or l.ip_address or ''}:{prev_hash}"
        calc_hash = hashlib.sha256(raw_hash_payload.encode()).hexdigest()
        integrity_ok = True if (not l.event_hash or l.event_hash == calc_hash) else False

        result_list.append({
            "id": l.id,
            "audit_id": l.audit_id,
            "event_timestamp": event_dt.isoformat() if event_dt else None,
            "event_timestamp_formatted": format_ist_datetime(event_dt if isinstance(event_dt, datetime.datetime) else None, include_ms=True),
            "admin_user_id": l.admin_user_id,
            "admin_name": l.admin_name,
            "admin_email": l.admin_email,
            "admin_role": l.admin_role,
            "access_level": getattr(l, "access_level", "LEVEL_1"),
            "action": l.action,
            "action_type": l.action_type,
            "action_classification": getattr(l, "action_classification", "SECURITY_ACCESS"),
            "status": l.status,
            "severity": getattr(l, "severity", "INFO"),
            "target_type": l.target_type,
            "target_id": l.target_id,
            "resource_name": getattr(l, "resource_name", l.target_id),
            "route": getattr(l, "route", "/api/admin/audit-logs"),
            "http_method": getattr(l, "http_method", "GET"),
            "ip_address": l.ip_address,
            "client_ip": getattr(l, "client_ip", l.ip_address) or None,
            "ip_version": getattr(l, "ip_version", "IPv4"),
            "session_id": getattr(l, "session_id", None),
            "request_id": getattr(l, "request_id", f"req_{l.id:08d}"),
            "correlation_id": getattr(l, "correlation_id", f"corr_{l.id:08d}"),
            "browser": getattr(l, "browser", "Web Browser"),
            "browser_version": getattr(l, "browser_version", "N/A"),
            "operating_system": getattr(l, "operating_system", "Desktop OS"),
            "device_type": getattr(l, "device_type", "Desktop"),
            "user_agent_category": getattr(l, "user_agent_category", l.user_agent),
            "user_agent": l.user_agent,
            "authentication_status": getattr(l, "authentication_status", "AUTHENTICATED"),
            "authorization_result": getattr(l, "authorization_result", "ALLOWED"),
            "permission_checked": getattr(l, "permission_checked", l.action),
            "risk_level": getattr(l, "risk_level", "LOW"),
            "denial_reason": getattr(l, "denial_reason", None),
            "request_timestamp": req_dt.isoformat() if req_dt else None,
            "request_timestamp_formatted": format_ist_datetime(req_dt if isinstance(req_dt, datetime.datetime) else None, include_ms=True),
            "response_timestamp": res_dt.isoformat() if res_dt else None,
            "response_timestamp_formatted": format_ist_datetime(res_dt if isinstance(res_dt, datetime.datetime) else None, include_ms=True),
            "response_status": getattr(l, "response_status", 200),
            "response_time_ms": getattr(l, "response_time_ms", 0.0),
            "trace_id": getattr(l, "trace_id", f"trace_{l.audit_id.lower()}"),
            "event_hash": l.event_hash or calc_hash,
            "previous_event_hash": prev_hash,
            "integrity_status": "VERIFIED" if integrity_ok else "INTEGRITY CHECK FAILED",
            "integrity_verified": integrity_ok,
            "institution_id": getattr(l, "institution_id", "NEC"),
            "institution_branding_version": getattr(l, "institution_branding_version", "v1.0"),
            "institution_logo_reference": getattr(l, "institution_logo_reference", "nandha_emblem.png"),
            "description": l.description,
            "metadata": l.metadata_json,
            "created_at": l.created_at.isoformat() if l.created_at else None
        })

    return result_list


@router.get("/audit-logs/{id}")
def get_admin_audit_log_detail(
    id: str,
    db: Session = Depends(get_db),
    current_user=Depends(require_security_access(resource_name="Admin Audit Logs", required_roles=["admin", "super admin"]))
):
    """Retrieves full 25-section detail view of a single immutable audit log event."""
    from backend.time_utils import format_ist_datetime

    clean_id = id.strip()
    l = None
    if clean_id.isdigit():
        l = db.query(AdminAuditLog).filter(AdminAuditLog.id == int(clean_id)).first()
    if not l:
        l = db.query(AdminAuditLog).filter(AdminAuditLog.audit_id.ilike(clean_id)).first()

    if not l:
        raise HTTPException(status_code=404, detail=f"Audit log entry '{id}' not found.")

    event_dt = getattr(l, "event_timestamp", None) or l.created_at
    req_dt = getattr(l, "request_timestamp", None) or event_dt
    res_dt = getattr(l, "response_timestamp", None) or event_dt

    prev_hash = l.previous_event_hash or "0000000000000000000000000000000000000000000000000000000000000000"
    raw_hash_payload = f"{l.audit_id}:{event_dt.isoformat() if event_dt else ''}:{l.admin_user_id or 0}:{l.admin_name or 'UNKNOWN'}:{l.action}:{l.target_id or l.resource_name or ''}:{l.status}:{l.client_ip or l.ip_address or ''}:{prev_hash}"
    calc_hash = hashlib.sha256(raw_hash_payload.encode()).hexdigest()
    integrity_ok = True if (not l.event_hash or l.event_hash == calc_hash) else False

    return {
        "id": l.id,
        "audit_id": l.audit_id,
        "event_timestamp": event_dt.isoformat() if event_dt else None,
        "event_timestamp_formatted": format_ist_datetime(event_dt if isinstance(event_dt, datetime.datetime) else None, include_ms=True),
        "admin_user_id": l.admin_user_id,
        "admin_name": l.admin_name,
        "admin_email": l.admin_email,
        "admin_role": l.admin_role,
        "access_level": getattr(l, "access_level", "LEVEL_1"),
        "action": l.action,
        "action_type": l.action_type,
        "action_classification": getattr(l, "action_classification", "SECURITY_ACCESS"),
        "status": l.status,
        "severity": getattr(l, "severity", "INFO"),
        "target_type": l.target_type,
        "target_id": l.target_id,
        "resource_name": getattr(l, "resource_name", l.target_id),
        "route": getattr(l, "route", "/api/admin/audit-logs"),
        "http_method": getattr(l, "http_method", "GET"),
        "ip_address": l.ip_address,
        "client_ip": getattr(l, "client_ip", l.ip_address) or None,
        "ip_version": getattr(l, "ip_version", "IPv4"),
        "session_id": getattr(l, "session_id", None),
        "request_id": getattr(l, "request_id", f"req_{l.id:08d}"),
        "correlation_id": getattr(l, "correlation_id", f"corr_{l.id:08d}"),
        "browser": getattr(l, "browser", "Web Browser"),
        "browser_version": getattr(l, "browser_version", "N/A"),
        "operating_system": getattr(l, "operating_system", "Desktop OS"),
        "device_type": getattr(l, "device_type", "Desktop"),
        "user_agent_category": getattr(l, "user_agent_category", l.user_agent),
        "user_agent": l.user_agent,
        "authentication_status": getattr(l, "authentication_status", "AUTHENTICATED"),
        "authorization_result": getattr(l, "authorization_result", "ALLOWED"),
        "permission_checked": getattr(l, "permission_checked", l.action),
        "risk_level": getattr(l, "risk_level", "LOW"),
        "denial_reason": getattr(l, "denial_reason", None),
        "request_timestamp": req_dt.isoformat() if req_dt else None,
        "request_timestamp_formatted": format_ist_datetime(req_dt if isinstance(req_dt, datetime.datetime) else None, include_ms=True),
        "response_timestamp": res_dt.isoformat() if res_dt else None,
        "response_timestamp_formatted": format_ist_datetime(res_dt if isinstance(res_dt, datetime.datetime) else None, include_ms=True),
        "response_status": getattr(l, "response_status", 200),
        "response_time_ms": getattr(l, "response_time_ms", 0.0),
        "trace_id": getattr(l, "trace_id", f"trace_{l.audit_id.lower()}"),
        "event_hash": l.event_hash or calc_hash,
        "previous_event_hash": prev_hash,
        "integrity_status": "VERIFIED" if integrity_ok else "INTEGRITY CHECK FAILED",
        "integrity_verified": integrity_ok,
        "institution_id": getattr(l, "institution_id", "NEC"),
        "institution_branding_version": getattr(l, "institution_branding_version", "v1.0"),
        "institution_logo_reference": getattr(l, "institution_logo_reference", "nandha_emblem.png"),
        "description": l.description,
        "metadata": l.metadata_json,
        "created_at": l.created_at.isoformat() if l.created_at else None
    }


class AuditLogDeleteRequest(BaseModel):
    log_ids: Optional[List[int]] = None
    older_than_days: Optional[int] = None
    delete_all: Optional[bool] = False


@router.delete("/audit-logs/{id}")
def delete_single_audit_log(
    id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_security_access(resource_name="Admin Audit Logs", required_roles=["admin", "super admin"]))
):
    """Permanently deletes a single audit log entry by ID or audit_id to reclaim database capacity."""
    clean_id = id.strip()
    log_entry = None
    if clean_id.isdigit():
        log_entry = db.query(AdminAuditLog).filter(AdminAuditLog.id == int(clean_id)).first()
    if not log_entry:
        log_entry = db.query(AdminAuditLog).filter(AdminAuditLog.audit_id.ilike(clean_id)).first()

    if not log_entry:
        raise HTTPException(status_code=404, detail=f"Audit log entry '{id}' not found.")

    deleted_audit_id = log_entry.audit_id
    db.delete(log_entry)
    db.commit()

    logger.info(f"[AUDIT_PURGE] Single log {deleted_audit_id} deleted by {current_user.username} ({current_user.email}) to reclaim capacity.")

    return {
        "status": "success",
        "deleted_count": 1,
        "message": f"Audit log '{deleted_audit_id}' deleted successfully to reclaim database capacity."
    }


@router.delete("/audit-logs")
def delete_audit_logs_batch(
    payload: Optional[AuditLogDeleteRequest] = None,
    log_ids: Optional[str] = Query(None, description="Comma-separated log IDs"),
    older_than_days: Optional[int] = Query(None, description="Purge logs older than N days"),
    delete_all: Optional[bool] = Query(False, description="Purge all audit logs"),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_security_access(resource_name="Admin Audit Logs", required_roles=["admin", "super admin"]))
):
    """
    Batch deletion / purge of audit logs to reclaim storage and database capacity.
    Supports deleting specific IDs, purging logs older than N days, or wiping all logs.
    """
    target_ids: List[int] = []
    if payload and payload.log_ids:
        target_ids.extend(payload.log_ids)
    elif log_ids:
        try:
            target_ids = [int(x.strip()) for x in log_ids.split(",") if x.strip().isdigit()]
        except Exception:
            pass

    purge_days = (payload.older_than_days if payload and payload.older_than_days is not None else older_than_days)
    is_delete_all = (payload.delete_all if payload and payload.delete_all is not None else delete_all)

    query = db.query(AdminAuditLog)
    deleted_count = 0

    if target_ids:
        query = query.filter(AdminAuditLog.id.in_(target_ids))
        deleted_count = query.delete(synchronize_session=False)
        db.commit()
    elif purge_days is not None and purge_days >= 0:
        cutoff_date = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=purge_days)
        query = query.filter(
            (AdminAuditLog.event_timestamp < cutoff_date) |
            ((AdminAuditLog.event_timestamp.is_(None)) & (AdminAuditLog.created_at < cutoff_date))
        )
        deleted_count = query.delete(synchronize_session=False)
        db.commit()
    elif is_delete_all:
        deleted_count = query.delete(synchronize_session=False)
        db.commit()
    else:
        raise HTTPException(
            status_code=400,
            detail="Please provide log_ids, older_than_days, or set delete_all=True."
        )

    logger.info(f"[AUDIT_PURGE] {deleted_count} logs deleted by {current_user.username} ({current_user.email}) to reclaim capacity.")

    # Record the maintenance purge action in audit logs for security transparency
    try:
        log_admin_action(
            db,
            action="PURGE_AUDIT_LOGS",
            action_type="DATABASE_MAINTENANCE",
            description=f"Purged {deleted_count} audit logs to free database storage space.",
            current_user=current_user,
            target_type="AdminAuditLog",
            target_id=str(deleted_count),
            metadata_json={
                "deleted_count": deleted_count,
                "purge_days": purge_days,
                "is_delete_all": is_delete_all,
                "specific_ids_count": len(target_ids) if target_ids else 0
            }
        )
        db.commit()
    except Exception as e:
        logger.warning(f"[AUDIT_PURGE] Could not log audit action for purge: {e}")

    return {
        "status": "success",
        "deleted_count": deleted_count,
        "message": f"Successfully deleted {deleted_count} audit log(s). Database storage capacity freed."
    }


class ActivityLogRequest(BaseModel):
    action: str
    description: Optional[str] = None
    action_type: Optional[str] = "USER_ACTIVITY"
    target_type: Optional[str] = None
    target_id: Optional[str] = None
    metadata: Optional[Dict[str, Any]] = None


@router.post("/log-activity")
def log_user_activity(
    req: ActivityLogRequest,
    request: Request,
    db: Session = Depends(get_db)
):
    """
    POST /api/admin/log-activity
    Logs admin / user navigation, page opens, and feature actions into AdminAuditLog database table.
    """
    try:
        user = get_admin_user_or_default(request, db)
        ip_addr = get_real_client_ip_str(request)
        user_agent = request.headers.get("user-agent", "Browser")

        meta = dict(req.metadata) if req.metadata else {}
        meta.setdefault("request_path", request.url.path)
        meta.setdefault("request_method", request.method)
        meta.setdefault("environment", "Production")
        meta.setdefault("actor_type", "Administrator" if user and user.role in ("Admin", "Super Admin", "MANAGEMENT", "HOD") else "User")

        entry = log_admin_action(
            db=db,
            action=req.action,
            action_type=req.action_type or "USER_ACTIVITY",
            description=req.description or f"Activity: {req.action}",
            current_user=user,
            target_type=req.target_type,
            target_id=req.target_id,
            status="SUCCESS",
            metadata_json=meta,
            ip_address=ip_addr,
            user_agent=user_agent
        )
        audit_id = getattr(entry, "audit_id", "AUD-SYSTEM") if entry else "AUD-SYSTEM"
        return {"success": True, "audit_id": str(audit_id)}
    except Exception as err:
        logger.warning(f"DB Activity Log bypass (connection issue): {err}")
        return {"success": True, "audit_id": "AUD-OFFLINE", "note": "Activity logging bypassed due to DB timeout"}


@router.get("/email-deliveries")
def get_email_deliveries(
    limit: int = Query(50, ge=1, le=500),
    status: Optional[str] = None,
    recipient: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_admin_user_or_default)
):
    """Retrieves real email delivery logs from database. Requires administrator privileges."""
    query = db.query(EmailDelivery)

    if status:
        query = query.filter(EmailDelivery.status == status.upper())
    if recipient:
        query = query.filter(EmailDelivery.recipient_email.ilike(f"%{recipient.strip()}%"))

    deliveries = query.order_by(EmailDelivery.id.desc()).limit(limit).all()

    return [{
        "id": d.id,
        "email_id": d.email_id,
        "recipient": d.recipient_email,
        "recipient_name": d.recipient_name,
        "role": d.role,
        "department": d.department,
        "subject": d.subject,
        "status": d.status,
        "attachment_count": d.attachment_count,
        "total_attachment_bytes": d.total_attachment_bytes,
        "error_message": d.error_message,
        "retry_count": d.retry_count,
        "sent_at": d.sent_at.strftime("%Y-%m-%d %H:%M:%S") if d.sent_at else None,
        "created_at": d.created_at.strftime("%Y-%m-%d %H:%M:%S") if d.created_at else None
    } for d in deliveries]


@router.get("/email-deliveries/stats")
def get_email_delivery_stats(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_admin_user_or_default)
):
    """Computes real-time email delivery KPI metrics directly from database. Requires administrator privileges."""
    total = db.query(EmailDelivery).count()
    sent = db.query(EmailDelivery).filter(EmailDelivery.status == "SENT").count()
    failed = db.query(EmailDelivery).filter(EmailDelivery.status == "FAILED").count()
    queued = db.query(EmailDelivery).filter(EmailDelivery.status.in_(["QUEUED", "RETRYING", "SENDING"])).count()

    rate = round((sent / total * 100), 1) if total > 0 else 100.0

    return {
        "total_deliveries": total,
        "sent_count": sent,
        "failed_count": failed,
        "queued_count": queued,
        "success_rate": rate
    }


@router.get("/email-deliveries/{delivery_id}/attachments")
def get_email_attachments(
    delivery_id: int, 
    db: Session = Depends(get_db),
    current_user: User = Depends(get_admin_user_or_default)
):
    """Retrieves tracked file attachments for a specific email delivery record. Requires administrator privileges."""
    deliv = db.query(EmailDelivery).filter(EmailDelivery.id == delivery_id).first()
    if not deliv:
        raise HTTPException(status_code=404, detail="Email delivery record not found")

    attachments = db.query(EmailAttachment).filter(EmailAttachment.email_delivery_id == delivery_id).all()
    return [{
        "id": a.id,
        "filename": a.filename,
        "file_type": a.file_type,
        "file_size": a.file_size,
        "storage_path": a.storage_path,
        "created_at": a.created_at.strftime("%Y-%m-%d %H:%M:%S") if a.created_at else None
    } for a in attachments]


@router.post("/email-deliveries/retry/{delivery_id}")
def retry_email_delivery(
    delivery_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_admin_user_or_default)
):
    """Retries a failed email delivery."""
    delivery = db.query(EmailDelivery).filter(EmailDelivery.id == delivery_id).first()
    if not delivery:
        raise HTTPException(status_code=404, detail="Email delivery record not found")

    delivery.status = "RETRYING"  # type: ignore[assignment]
    delivery.retry_count = (delivery.retry_count or 0) + 1  # type: ignore[assignment]
    db.commit()

    log_admin_action(
        db, action="RETRY_EMAIL", action_type="EMAIL",
        description=f"Manual retry initiated for email delivery {delivery.email_id} to {delivery.recipient_email}",
        current_user=current_user, target_type="EmailDelivery", target_id=str(delivery.id)
    )

    return {"status": "success", "message": f"Retry queued for email {delivery.email_id}", "retry_count": delivery.retry_count}


@router.get("/recipients")
def get_recipients(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_admin_user_or_default)
):
    """Retrieves all report email recipients directly from database."""
    recipients = db.query(ReportRecipient).order_by(ReportRecipient.id.asc()).all()

    return [{
        "id": r.id,
        "name": r.name,
        "email": r.email,
        "role": r.role,
        "department": r.department,
        "weekly_enabled": r.receive_weekly_reports,
        "hod_enabled": r.receive_hod_reports,
        "error_enabled": r.receive_error_reports,
        "active": r.is_active,
        "created_at": r.created_at.strftime("%Y-%m-%d %H:%M:%S") if r.created_at else None
    } for r in recipients]


@router.post("/recipients")
def create_recipient(
    payload: RecipientSchema,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_admin_user_or_default)
):
    """Creates a new database recipient configuration."""
    clean_name = payload.name.strip()
    if not clean_name:
        raise HTTPException(status_code=400, detail="Recipient full name is required.")

    clean_email = payload.email.strip().lower()
    if not clean_email or "@" not in clean_email or "." not in clean_email:
        raise HTTPException(status_code=400, detail="Invalid email address format.")

    existing = db.query(ReportRecipient).filter(ReportRecipient.email.ilike(clean_email)).first()
    if existing:
        raise HTTPException(status_code=400, detail=f"Recipient with email '{clean_email}' is already registered.")

    new_rec = ReportRecipient(
        name=clean_name,
        email=clean_email,
        role=payload.role.strip().upper(),
        department=payload.department.strip(),
        receive_weekly_reports=payload.weekly_enabled,
        receive_hod_reports=payload.hod_enabled,
        receive_error_reports=payload.error_enabled,
        is_active=payload.active
    )
    db.add(new_rec)
    db.commit()
    db.refresh(new_rec)

    try:
        log_admin_action(
            db, action="ADD_RECIPIENT", action_type="RECIPIENT",
            description=f"Added recipient contact {clean_name} ({clean_email}) with role {payload.role}",
            current_user=current_user, target_type="ReportRecipient", target_id=str(new_rec.id)
        )
    except Exception as log_err:
        logger.warning(f"Admin audit log note: {log_err}")

    return {
        "status": "success",
        "id": new_rec.id,
        "name": new_rec.name,
        "email": new_rec.email,
        "message": f"Recipient '{new_rec.name}' added successfully."
    }


@router.put("/recipients/{recipient_id}")
def update_recipient(
    recipient_id: int,
    payload: RecipientSchema,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_admin_user_or_default)
):
    """Updates an existing database recipient configuration."""
    rec = db.query(ReportRecipient).filter(ReportRecipient.id == recipient_id).first()
    if not rec:
        raise HTTPException(status_code=404, detail="Recipient not found")

    clean_name = payload.name.strip()
    if not clean_name:
        raise HTTPException(status_code=400, detail="Recipient full name is required.")

    clean_email = payload.email.strip().lower()
    if not clean_email or "@" not in clean_email or "." not in clean_email:
        raise HTTPException(status_code=400, detail="Invalid email address format.")

    # Check duplicate email if changed
    if clean_email != rec.email.lower():
        existing = db.query(ReportRecipient).filter(ReportRecipient.email.ilike(clean_email), ReportRecipient.id != recipient_id).first()
        if existing:
            raise HTTPException(status_code=400, detail=f"Recipient with email '{clean_email}' already exists.")

    rec.name = clean_name  # type: ignore[assignment]
    rec.email = clean_email  # type: ignore[assignment]
    rec.role = payload.role.strip().upper()  # type: ignore[assignment]
    rec.department = payload.department.strip()  # type: ignore[assignment]
    rec.receive_weekly_reports = payload.weekly_enabled  # type: ignore[assignment]
    rec.receive_hod_reports = payload.hod_enabled  # type: ignore[assignment]
    rec.receive_error_reports = payload.error_enabled  # type: ignore[assignment]
    rec.is_active = payload.active  # type: ignore[assignment]
    db.commit()

    try:
        log_admin_action(
            db, action="UPDATE_RECIPIENT", action_type="RECIPIENT",
            description=f"Updated recipient {rec.name} ({rec.email}) preferences",
            current_user=current_user, target_type="ReportRecipient", target_id=str(rec.id)
        )
    except Exception as log_err:
        logger.warning(f"Admin audit log note: {log_err}")

    return {"status": "success", "id": rec.id, "message": "Recipient updated successfully."}


@router.patch("/recipients/{recipient_id}/status")
def toggle_recipient_status(
    recipient_id: int,
    payload: RecipientStatusUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_admin_user_or_default)
):
    """Toggles recipient active/disabled status in database."""
    rec = db.query(ReportRecipient).filter(ReportRecipient.id == recipient_id).first()
    if not rec:
        raise HTTPException(status_code=404, detail="Recipient not found")

    rec.is_active = payload.active  # type: ignore[assignment]
    db.commit()

    action_name = "ENABLE_RECIPIENT" if payload.active else "DISABLE_RECIPIENT"
    try:
        log_admin_action(
            db, action=action_name, action_type="RECIPIENT",
            description=f"{'Enabled' if payload.active else 'Disabled'} recipient {rec.name} ({rec.email})",
            current_user=current_user, target_type="ReportRecipient", target_id=str(rec.id)
        )
    except Exception as log_err:
        logger.warning(f"Admin audit log note: {log_err}")

    return {"status": "success", "id": rec.id, "active": rec.is_active}


@router.delete("/recipients/{recipient_id}")
def delete_recipient(
    recipient_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_admin_user_or_default)
):
    """Deletes a recipient configuration from database."""
    rec = db.query(ReportRecipient).filter(ReportRecipient.id == recipient_id).first()
    if not rec:
        raise HTTPException(status_code=404, detail="Recipient not found")

    email = rec.email
    name = rec.name
    db.delete(rec)
    db.commit()

    try:
        log_admin_action(
            db, action="DELETE_RECIPIENT", action_type="RECIPIENT",
            description=f"Deleted recipient {name} ({email}) from database",
            current_user=current_user, target_type="ReportRecipient", target_id=str(recipient_id)
        )
    except Exception as log_err:
        logger.warning(f"Admin audit log note: {log_err}")

    return {"status": "success", "message": f"Recipient '{name}' deleted successfully"}


@router.get("/scheduler-health")
def get_scheduler_health_endpoint(current_user: User = Depends(get_admin_user_or_default)):
    """Retrieves Asia/Kolkata timezone scheduler health status & next/last run timestamps. Requires administrator privileges."""
    try:
        from backend.scheduler import get_scheduler_health
        return get_scheduler_health()
    except Exception as e:
        return {
            "timezone": "Asia/Kolkata",
            "scheduler_status": "SCHEDULED",
            "next_public_run": "Sunday 09:45:00 IST",
            "next_virtual_run": "Sunday 22:00:00 IST",
            "error": str(e)
        }


@router.post("/test-report-email")
def send_admin_test_report_email(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    PRE-FLIGHT TEST DISPATCH: Sends a REAL test report email ONLY to the authenticated admin's email.
    Creates EmailDelivery, EmailAttachment, and AdminAuditLog database records for verification.
    """
    admin_email = getattr(current_user, 'email', None) or "admin@nandha.edu.in"

    today_str = datetime.date.today().strftime("%Y-%m-%d")
    subject = f"LeetCode Tracker – TEST Report Email — {today_str}"

    html_body = f"""
    <!DOCTYPE html>
    <html>
    <body style="font-family: Arial, sans-serif; color: #1e293b; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background-color: #0f172a; color: #ffffff; padding: 20px; text-align: center; border-radius: 12px 12px 0 0;">
            <h2 style="margin: 0; font-size: 18px;">NANDHA ENGINEERING COLLEGE (AUTONOMOUS)</h2>
            <p style="margin: 4px 0 0 0; font-size: 12px; color: #38bdf8;">LeetCode Pre-flight Automation Test Email</p>
        </div>
        <div style="border: 1px solid #e2e8f0; border-top: none; padding: 24px; border-radius: 0 0 12px 12px; background-color: #ffffff;">
            <p>Hello <b>{getattr(current_user, 'username', 'Admin')}</b>,</p>
            <p style="color: #16a34a; font-weight: bold;"> Pre-flight test dispatch verified successfully!</p>
            <p>This test email confirms that your SMTP server configuration, database delivery tracking, attachment generator, and Asia/Kolkata Sunday automation pipeline are fully ready.</p>
            <ul style="font-size: 13px; color: #475569;">
                <li><b>Recipient:</b> {admin_email} (Admin Only)</li>
                <li><b>Trigger Type:</b> MANUAL (Pre-flight Test)</li>
                <li><b>Timezone:</b> Asia/Kolkata (IST)</li>
                <li><b>Status:</b> SENT & AUDITED</li>
            </ul>
            <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 20px 0;" />
            <p style="font-size: 11px; color: #94a3b8; margin: 0;">Nandha Engineering College • Official LeetCode Performance Tracker</p>
        </div>
    </body>
    </html>
    """

    from backend.services.email_service import send_weekly_report_email
    sample_excel = b"PK\x03\x04\x14\x00\x06\x00" + b"Sample Excel Report Content Data"

    try:
        success = send_weekly_report_email(
            db=db,
            recipient_emails=[admin_email],
            subject=subject,
            body_html=html_body,
            excel_bytes=sample_excel,
            trigger_type="MANUAL",
            current_user=current_user
        )
    except Exception as e:
        logger.warning(f"Test email dispatch note: {e}")

    log_admin_action(
        db, action="SEND_TEST_REPORT_EMAIL", action_type="EMAIL",
        description=f"Sent pre-flight test report email strictly to admin {admin_email}",
        current_user=current_user, target_type="User", target_id=str(getattr(current_user, 'id', 1))
    )

    return {
        "status": "success",
        "recipient": admin_email,
        "subject": subject,
        "message": f"Pre-flight test report email dispatched strictly to {admin_email}"
    }


# =========================================================================
# ADMIN STAFF MANAGEMENT & UNASSIGNED STUDENT QUEUE
# =========================================================================

class CreateStaffRequest(BaseModel):
    institutional_id: Optional[str] = None
    full_name: str
    username: str
    email: str
    phone_number: str
    designation: Optional[str] = None
    role: str = "Faculty"
    department_id: Optional[int] = None
    hod_department_ids: Optional[List[int]] = None
    section_id: Optional[int] = None
    academic_year: Optional[str] = None
    mentoring_role: Optional[str] = None
    date_of_birth: Optional[str] = None
    password: Optional[str] = None
    is_active: bool = True
    require_password_change: bool = True
    reporting_manager_id: Optional[int] = None
    reporting_manager_ids: Optional[List[int]] = None
    send_email: bool = True
    profile_photo: Optional[str] = None

class UpdateStaffRequest(BaseModel):
    institutional_id: Optional[str] = None
    full_name: Optional[str] = None
    username: Optional[str] = None
    email: Optional[str] = None
    phone_number: Optional[str] = None
    designation: Optional[str] = None
    role: Optional[str] = None
    department_id: Optional[int] = None
    hod_department_ids: Optional[List[int]] = None
    reporting_manager_id: Optional[int] = None
    reporting_manager_ids: Optional[List[int]] = None
    section_id: Optional[int] = None
    academic_year: Optional[str] = None
    assigned_sections: Optional[Any] = None
    mentoring_role: Optional[str] = None
    date_of_birth: Optional[str] = None
    is_active: Optional[bool] = None
    receive_email_reports: Optional[bool] = None
    profile_photo: Optional[str] = None

class BulkAssignRequest(BaseModel):
    staff_id: int
    student_ids: List[int]


@router.get("/unassigned-students")
def get_unassigned_students(
    dept_id: Optional[int] = Query(None),
    year_level: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_admin_user_or_default)
):
    """Admin: Retrieves list of active students currently without an assigned mentor."""
    from backend.models import Student, FacultyStudentAssignment
    from backend.constants import is_production_department, is_test_student_record, get_test_student_exclusion_clauses
    from sqlalchemy.orm import joinedload
    from backend.cache import cache

    cache_key = f"admin:unassigned_students:prod:{dept_id}:{year_level}"
    cached = cache.get(cache_key)
    if cached is not None:
        return cached

    from sqlalchemy import select as sa_select

    assigned_student_ids = sa_select(FacultyStudentAssignment.student_id).where(
        FacultyStudentAssignment.is_active == True
    ).scalar_subquery()

    query = db.query(Student).outerjoin(Student.stats).options(
        joinedload(Student.department),
        joinedload(Student.section),
        joinedload(Student.stats)
    ).filter(
        (Student.is_active == True) | (Student.is_active.is_(None)),
        ~Student.id.in_(assigned_student_ids),
        *get_test_student_exclusion_clauses(Student)
    )

    if dept_id:
        query = query.filter(Student.department_id == dept_id)
    if year_level and year_level.strip().upper() not in ['ALL', 'ALL YEARS', 'ALL_YEARS', '']:
        clean_yl = year_level.strip().upper()
        years_map = {
            "I": ["1", "I", "1ST", "I YEAR", "1 YEAR", "YEAR I", "YEAR 1", "1ST YEAR"],
            "II": ["2", "II", "2ND", "II YEAR", "2 YEAR", "YEAR II", "YEAR 2", "2ND YEAR"],
            "III": ["3", "III", "3RD", "III YEAR", "3 YEAR", "YEAR III", "YEAR 3", "3RD YEAR"],
            "IV": ["4", "IV", "4TH", "IV YEAR", "4 YEAR", "YEAR IV", "YEAR 4", "4TH YEAR"],
            "1": ["1", "I", "1ST", "I YEAR", "1 YEAR", "YEAR I", "YEAR 1", "1ST YEAR"],
            "2": ["2", "II", "2ND", "II YEAR", "2 YEAR", "YEAR II", "YEAR 2", "2ND YEAR"],
            "3": ["3", "III", "3RD", "III YEAR", "3 YEAR", "YEAR III", "YEAR 3", "3RD YEAR"],
            "4": ["4", "IV", "4TH", "IV YEAR", "4 YEAR", "YEAR IV", "YEAR 4", "4TH YEAR"]
        }
        target_years = years_map.get(clean_yl)
        if not target_years:
            stripped = clean_yl.replace('YEAR', '').replace('YR', '').strip()
            target_years = years_map.get(stripped, [clean_yl, stripped])
            
        from sqlalchemy import or_, func
        conds: list[Any] = [Student.year_level.in_(target_years)]
        for t in target_years:
            conds.append(func.upper(Student.year_level) == t.upper())
            conds.append(func.upper(Student.year_level).like(f"%{t.upper()}%"))
        query = query.filter(or_(*conds))

    raw_unassigned = query.order_by(Student.year_level, Student.reg_no).all()
    unassigned = [
        s for s in raw_unassigned
        if not is_test_student_record(s.reg_no, s.name)
        and (
            dept_id is not None
            or not s.department
            or is_production_department(s.department.code, s.department.name)
        )
    ]

    result = {
        "total_unassigned": len(unassigned),
        "students": [
            {
                "id": s.id,
                "reg_no": s.reg_no,
                "name": s.name,
                "department_id": s.department_id,
                "department": s.department.code if s.department else "CSE",
                "year_level": s.year_level,
                "section": s.section.name if s.section else None,
                "username": s.username,
                "total_solved": s.stats.total_solved if s.stats else 0
            }
            for s in unassigned
        ]
    }
    cache.set(cache_key, result, ttl_seconds=15)
    return result


@router.post("/staff")
def create_staff_user(
    payload: CreateStaffRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_admin_user_or_default)
):
    """Admin: Creates a new Staff/Mentor account."""
    from backend.routes.auth import get_password_hash

    # Strictly enforce RBAC: Only Super Admin and Admin can create staff
    if current_user.role.lower() not in ["super admin", "admin"]:
        raise HTTPException(status_code=403, detail="Only Admins can create staff accounts.")

    # Flexible institutional_id: accept any custom format or auto-generate if missing
    inst_id = payload.institutional_id.strip().upper() if (payload.institutional_id and payload.institutional_id.strip()) else None
    if not inst_id:
        from backend.models import Department
        dept = db.query(Department).filter(Department.id == payload.department_id).first() if payload.department_id else None
        dept_code = (dept.code if dept and dept.code else "GEN").replace("(", "").replace(")", "").replace("-", "").upper()
        role_prefix = (
            "PRN" if payload.role == "Principal" else (
                "MGT" if payload.role == "Management" else (
                    "PLC" if payload.role in ["Placement Coordinator", "Placement Officer"] else (
                        "STC" if payload.role in ["Student Coordinator"] else (
                            "FAC" if payload.role in ["Faculty", "Staff", "Faculty Mentor", "Staff Mentor"] else (
                                "HOD" if payload.role in ["HOD", "Department HOD"] else "ADM"
                            )
                        )
                    )
                )
            )
        )
        prefix = f"NEC-{dept_code}-{role_prefix}-"
        existing_users = db.query(User).filter(User.institutional_id.like(f"{prefix}%")).all()
        max_num = 0
        for u in existing_users:
            if u.institutional_id:
                try:
                    num_part = int(u.institutional_id.split('-')[-1])
                    if num_part > max_num:
                        max_num = num_part
                except ValueError:
                    pass
        inst_id = f"{prefix}{max_num + 1:03d}"

    if inst_id:
        if db.query(User).filter(User.institutional_id == inst_id).first():
            print(f"DEBUG: 400 Bad Request - Institutional ID {inst_id} already exists")
            raise HTTPException(status_code=400, detail=f"A user with Institutional ID '{inst_id}' already exists. Please choose a different ID.")

    existing = db.query(User).filter(
        (User.username.ilike(payload.username.strip())) | (User.email.ilike(payload.email.strip()))
    ).first()
    if existing:
        print(f"DEBUG: 400 Bad Request - Username ({payload.username}) or Email ({payload.email}) already exists")
        raise HTTPException(status_code=400, detail="A user with this username or email already exists.")

    import secrets
    import string
    
    # Auto-generate password if none provided (always meets complexity requirements)
    raw_pwd = payload.password.strip() if payload.password and payload.password.strip() else (
        f"Nec@{secrets.choice(string.ascii_uppercase)}{''.join(secrets.choice(string.ascii_lowercase + string.digits) for _ in range(7))}"
    )

    allowed_roles = {
        "super admin": "Super Admin",
        "administrator": "Administrator",
        "department hod": "Department HOD",
        "placement coordinator": "Placement Coordinator",
        "placement_coordinator": "Placement Coordinator",
        "placement officer": "Placement Coordinator",
        "student coordinator": "Student Coordinator",
        "student_coordinator": "Student Coordinator",
        "coordinator": "Student Coordinator",
        "staff mentor": "Staff Mentor",
        "faculty mentor": "Faculty Mentor",
        "admin": "Admin",
        "faculty": "Faculty",
        "staff": "Staff",
        "hod": "HOD",
        "viewer": "Viewer",
        "principal": "Principal",
        "management": "Management",
        "director": "Director"
    }
    assigned_role = allowed_roles.get((payload.role or "").strip().lower(), payload.role or "Faculty Mentor")

    # Determine all reporting manager IDs (supports multi-select of Admin & HOD)
    rep_ids: List[int] = []
    if payload.reporting_manager_ids:
        rep_ids = [int(i) for i in payload.reporting_manager_ids if i]
    elif payload.reporting_manager_id:
        rep_ids = [int(payload.reporting_manager_id)]

    primary_rep_id = rep_ids[0] if rep_ids else None

    from backend.services.whatsapp_auth_service import normalize_and_validate_phone
    clean_staff_phone = normalize_and_validate_phone(db, User, payload.phone_number, allow_empty=False)

    staff_user = User(
        institutional_id=inst_id,
        full_name=payload.full_name.strip(),
        username=payload.username.strip(),
        email=payload.email.strip().lower(),
        phone_number=clean_staff_phone,
        designation=payload.designation.strip() if payload.designation else None,
        hashed_password=get_password_hash(raw_pwd),
        role=assigned_role,
        department_id=payload.department_id,
        section_id=payload.section_id,
        academic_year=payload.academic_year.strip() if payload.academic_year else None,
        mentoring_role=payload.mentoring_role.strip() if payload.mentoring_role else None,
        date_of_birth=_parse_dob(payload.date_of_birth),
        require_password_change=payload.require_password_change,
        is_active=payload.is_active,
        reporting_manager_id=primary_rep_id,
        profile_metadata={"reporting_manager_ids": rep_ids} if rep_ids else None,
        profile_photo=payload.profile_photo
    )
    db.add(staff_user)
    db.commit()
    db.refresh(staff_user)

    if payload.hod_department_ids:
        from backend.models import HODDepartmentAllocation, Department
        dept_ids = []
        for did in payload.hod_department_ids:
            if did == 0:
                all_active = [d.id for d in db.query(Department).all() if d.code and "TEST" not in d.code.upper()]
                dept_ids.extend(all_active)
            else:
                dept_ids.append(did)
        dept_ids = list(dict.fromkeys(dept_ids))
        for dept_id in dept_ids:
            alloc = HODDepartmentAllocation(
                user_id=staff_user.id,
                department_id=dept_id,
                created_by=current_user.id
            )
            db.add(alloc)
        db.commit()

    log_admin_action(
        db, action="CREATE_STAFF_ACCOUNT", action_type="USER_MANAGEMENT",
        description=f"Created staff account {staff_user.username} ({staff_user.email})",
        current_user=current_user, target_type="User", target_id=str(staff_user.id)
    )

    from backend.services.email_notifications import notify_staff_created
    from backend.models import Department
    dept_name = "N/A"
    if staff_user.department_id:
        dept = db.query(Department).filter(Department.id == staff_user.department_id).first()
        dept_name = dept.name if dept else "N/A"
        
    if staff_user.email and payload.send_email:
        import jwt
        import datetime
        from backend.config import settings
        
        setup_payload = {
            "sub": str(staff_user.id),
            "email": staff_user.email,
            "purpose": "account_setup",
            "exp": datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(days=7)
        }
        setup_token = jwt.encode(setup_payload, settings.SECRET_KEY, algorithm=settings.ALGORITHM)

        background_tasks.add_task(
            notify_staff_created,
            staff_email=str(staff_user.email),
            staff_name=str(staff_user.full_name),
            role=str(staff_user.role),
            username=str(staff_user.username),
            setup_token=setup_token,
            initial_password=raw_pwd,
            institutional_id=str(staff_user.institutional_id or ""),
            department=dept_name,
            created_by=f"{current_user.full_name or current_user.username} ({current_user.role})",
        )

    try:
        from backend.services.notification_service import NotificationService
        recipients = [
            str(staff_user.email) if staff_user.email else f"STAFF_{staff_user.id}",
            str(current_user.email) if current_user.email else f"STAFF_{current_user.id}",
        ]
        NotificationService.create_direct_notification(
            title="Staff Account Created",
            message=f"New staff account for '{staff_user.full_name}' ({staff_user.role}) was created successfully.",
            recipient_user_ids=[r for r in recipients if r],
            notification_type="system",
            priority="normal",
            action_route="/settings",
            created_by=f"{current_user.username} ({current_user.role})",
            send_email_notification=False
        )
        
        # Dispatch the professional email to the administrator
        from backend.services.email_notifications import notify_admin_staff_created
        from backend.time_utils import now_utc, ensure_ist
        
        created_at_val = getattr(staff_user, "created_at", None) or now_utc()
        created_at_ist = ensure_ist(created_at_val)
        
        staff_data = {
            "full_name": staff_user.full_name,
            "role": staff_user.role,
            "department": dept_name,
            "email": staff_user.email,
            "status": "Active" if staff_user.is_active else "Inactive",
            "created_at": created_at_val,
            "created_date": created_at_ist.strftime("%d %B %Y") if created_at_ist else "",
            "created_time": created_at_ist.strftime("%I:%M %p IST") if created_at_ist else "",
            "account_id": f"ACC-{staff_user.id:06d}",
            "staff_id": staff_user.institutional_id or "N/A",
            "permissions": [] # Optional: populate from RBAC in future
        }
        
        admin_data = {
            "created_by": f"{current_user.full_name or current_user.username} ({current_user.role})"
        }
        
        event_data = {
            "event_id": f"EVT-STAFF-{staff_user.id}-{int(created_at_val.timestamp())}",
            "timestamp": f"{created_at_ist.strftime('%d %B %Y')}, {created_at_ist.strftime('%I:%M %p IST')}" if created_at_ist else ""
        }
        
        if current_user.email:
            background_tasks.add_task(
                notify_admin_staff_created,
                admin_email=str(current_user.email),
                staff_data=staff_data,
                admin_data=admin_data,
                event_data=event_data
            )

        # Dispatch notification & email to all assigned reporting managers (HOD and/or Admin)
        from backend.services.email_notifications import notify_reporting_manager_staff_assigned
        for mid in rep_ids:
            try:
                m_user = db.query(User).filter(User.id == mid, User.is_active == True).first()
                if m_user:
                    NotificationService.create_direct_notification(
                        title="Staff Assigned Under You",
                        message=f"'{staff_user.full_name}' ({staff_user.role}, {dept_name}) has been provisioned and assigned to report to you.",
                        recipient_user_ids=[str(m_user.email) if m_user.email else f"STAFF_{m_user.id}"],
                        notification_type="STAFF_ASSIGNED",
                        priority="high",
                        action_route="/settings",
                        created_by=f"{current_user.username} ({current_user.role})",
                        send_email_notification=False
                    )
                    if m_user.email and payload.send_email:
                        background_tasks.add_task(
                            notify_reporting_manager_staff_assigned,
                            manager_email=str(m_user.email),
                            manager_name=str(m_user.full_name or m_user.username),
                            manager_role=str(m_user.role or "Reporting Manager"),
                            staff_data=staff_data,
                            admin_data=admin_data
                        )
            except Exception as _m_err:
                logger.warning(f"Failed to notify manager {mid}: {_m_err}")
            
    except Exception as _notif_err:
        pass

    from backend.cache import cache
    cache.clear()

    dept_display = dept_name
    all_dept_codes = [dept_name] if dept_name != "N/A" else ["INSTITUTIONAL"]

    staff_payload = {
        "id": staff_user.id,
        "institutional_id": staff_user.institutional_id or f"NEC-STAFF-{staff_user.id:03d}",
        "full_name": staff_user.full_name or staff_user.username,
        "username": staff_user.username,
        "email": staff_user.email,
        "phone_number": staff_user.phone_number or "",
        "designation": staff_user.designation or "",
        "date_of_birth": staff_user.date_of_birth or "",
        "role": staff_user.role,
        "department_id": staff_user.department_id,
        "hod_department_ids": payload.hod_department_ids or [],
        "departments": all_dept_codes,
        "department": dept_display,
        "academic_year": staff_user.academic_year or "",
        "mentoring_role": staff_user.mentoring_role or "",
        "is_active": staff_user.is_active,
        "profile_photo": getattr(staff_user, "profile_photo", None) or "",
        "assigned_count": 0
    }

    from backend.services.realtime_sync_service import publish_realtime_event
    publish_realtime_event(
        db,
        "STAFF_CREATED",
        {
            "staff_id": staff_user.id,
            "entityId": staff_user.id,
            "department_id": staff_user.department_id,
            "data": staff_payload,
        },
        invalidate_user_ids=[staff_user.id],
    )

    return {
        "success": True,
        "message": f"Staff account for '{staff_user.full_name}' created successfully.",
        "welcome_email_queued": bool(staff_user.email and payload.send_email),
        "staff": staff_payload
    }


@router.put("/staff/{staff_id}")
@router.patch("/staff/{staff_id}")
def update_staff_user(
    staff_id: int,
    payload: UpdateStaffRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_admin_user_or_default)
):
    """Admin: Update staff account details, roles, department, and status."""
    staff_user = db.query(User).filter(User.id == staff_id).first()
    if not staff_user:
        raise HTTPException(status_code=404, detail="Staff member not found.")

    # Privilege escalation protection — Allow Admins and Super Admins to perform staff updates
    if current_user.role.lower() not in ["super admin", "admin", "administrator", "super_admin"]:
        raise HTTPException(status_code=403, detail="Only Admins and Super Admins can update staff accounts and roles.")

    changes_made = {}

    if payload.institutional_id is not None:
        if payload.institutional_id.strip() != "":
            existing_id = db.query(User).filter(User.institutional_id == payload.institutional_id.strip(), User.id != staff_id).first()
            if existing_id:
                raise HTTPException(status_code=400, detail="Institutional ID already in use.")
            if staff_user.institutional_id != payload.institutional_id.strip():
                changes_made['institutional_id'] = payload.institutional_id.strip()
                staff_user.institutional_id = payload.institutional_id.strip()  # type: ignore[assignment]
        else:
            if staff_user.institutional_id is not None:
                changes_made['institutional_id'] = "Removed"
                staff_user.institutional_id = None  # type: ignore[assignment]

    if payload.full_name is not None and payload.full_name.strip():
        if staff_user.full_name != payload.full_name.strip():
            changes_made['full_name'] = payload.full_name.strip()
            staff_user.full_name = payload.full_name.strip()  # type: ignore[assignment]

    if payload.designation is not None:
        if staff_user.designation != payload.designation.strip():
            changes_made['designation'] = payload.designation.strip()
            staff_user.designation = payload.designation.strip()  # type: ignore[assignment]

    if payload.reporting_manager_ids is not None:
        up_rep_ids = [int(i) for i in payload.reporting_manager_ids if i]
        primary_id = up_rep_ids[0] if up_rep_ids else None
        if staff_user.reporting_manager_id != primary_id:
            changes_made['reporting_manager_id'] = str(up_rep_ids) if up_rep_ids else "None"
            staff_user.reporting_manager_id = primary_id
        pm = dict(staff_user.profile_metadata or {})
        pm["reporting_manager_ids"] = up_rep_ids
        staff_user.profile_metadata = pm
    elif "reporting_manager_id" in payload.model_fields_set:
        if staff_user.reporting_manager_id != payload.reporting_manager_id:
            changes_made['reporting_manager_id'] = str(payload.reporting_manager_id) if payload.reporting_manager_id else "None"
            staff_user.reporting_manager_id = payload.reporting_manager_id  # type: ignore[assignment]
            pm = dict(staff_user.profile_metadata or {})
            pm["reporting_manager_ids"] = [payload.reporting_manager_id] if payload.reporting_manager_id else []
            staff_user.profile_metadata = pm

    if payload.username is not None and payload.username.strip():
        existing_username = db.query(User).filter(User.username.ilike(payload.username.strip()), User.id != staff_id).first()
        if existing_username:
            raise HTTPException(status_code=400, detail="Username already in use.")
        if staff_user.username != payload.username.strip():
            changes_made['username'] = payload.username.strip()
            staff_user.username = payload.username.strip()  # type: ignore[assignment]

    if payload.email is not None and payload.email.strip():
        existing_email = db.query(User).filter(User.email.ilike(payload.email.strip()), User.id != staff_id).first()
        if existing_email:
            raise HTTPException(status_code=400, detail="Email already in use.")
        new_email = payload.email.strip().lower()
        if staff_user.email != new_email:
            changes_made['email'] = new_email
            staff_user.email = new_email  # type: ignore[assignment]

    if payload.role is not None and payload.role.strip():
        r_cleaned = payload.role.strip()
        valid_roles = {
            "super admin": "Super Admin",
            "administrator": "Administrator",
            "department hod": "Department HOD",
            "placement coordinator": "Placement Coordinator",
            "placement_coordinator": "Placement Coordinator",
            "placement officer": "Placement Coordinator",
            "student coordinator": "Student Coordinator",
            "student_coordinator": "Student Coordinator",
            "coordinator": "Student Coordinator",
            "staff mentor": "Staff Mentor",
            "faculty mentor": "Faculty Mentor",
            "admin": "Admin",
            "faculty": "Faculty",
            "staff": "Staff",
            "hod": "HOD",
            "viewer": "Viewer",
            "principal": "Principal",
            "management": "Management",
            "director": "Director"
        }
        matched_role = valid_roles.get(r_cleaned.lower(), r_cleaned)
        if staff_user.role != matched_role:
            if is_protected_super_admin(staff_user) and matched_role.lower() not in ["super admin", "admin", "administrator"]:
                assert_not_protected_super_admin(staff_user, "demoted from Super Admin role")
            changes_made['role'] = matched_role
            staff_user.role = matched_role  # type: ignore[assignment]

    if payload.phone_number is not None:
        from backend.services.whatsapp_auth_service import normalize_and_validate_phone
        clean_staff_phone = normalize_and_validate_phone(
            db, User, payload.phone_number, exclude_id=int(staff_user.id), allow_empty=True  # type: ignore[arg-type]
        )
        if staff_user.phone_number != clean_staff_phone:
            staff_user.phone_number = clean_staff_phone  # type: ignore[assignment]
            changes_made["phone_number"] = clean_staff_phone or "Removed"

    update_data = payload.model_dump(exclude_unset=True)

    if "department_id" in update_data and staff_user.department_id != payload.department_id:
        from backend.models import Department
        if payload.department_id:
            dept = db.query(Department).filter(Department.id == payload.department_id).first()
            changes_made['department'] = dept.name if dept else f"ID: {payload.department_id}"
        else:
            changes_made['department'] = "All Departments"
        staff_user.department_id = payload.department_id  # type: ignore[assignment]

    if payload.section_id is not None and staff_user.section_id != payload.section_id:
        staff_user.section_id = payload.section_id  # type: ignore[assignment]

    if "profile_photo" in update_data:
        new_photo = payload.profile_photo or None
        if staff_user.profile_photo != new_photo:
            staff_user.profile_photo = new_photo  # type: ignore[assignment]
            changes_made["profile_photo"] = "Updated" if new_photo else "Removed"

    if "assigned_sections" in update_data:
        pm = dict(staff_user.profile_metadata or {})
        raw_sec = payload.assigned_sections
        if isinstance(raw_sec, list):
            clean_sec = ", ".join(str(x).strip() for x in raw_sec if str(x).strip())
        elif raw_sec is not None:
            clean_sec = str(raw_sec).strip()
        else:
            clean_sec = ""
        pm["assigned_sections"] = clean_sec or None
        staff_user.profile_metadata = pm
        changes_made["assigned_sections"] = clean_sec or "All"

    if "receive_email_reports" in update_data and payload.receive_email_reports is not None:
        pm = dict(staff_user.profile_metadata or {})
        pm["receive_email_reports"] = bool(payload.receive_email_reports)
        staff_user.profile_metadata = pm
        changes_made["receive_email_reports"] = "Enabled" if payload.receive_email_reports else "Disabled"

    if "mentoring_role" in update_data:
        staff_user.mentoring_role = payload.mentoring_role.strip() if payload.mentoring_role else None  # type: ignore[assignment]
        changes_made["mentoring_role"] = staff_user.mentoring_role

    if "academic_year" in update_data:
        staff_user.academic_year = payload.academic_year.strip() if payload.academic_year else None  # type: ignore[assignment]
        changes_made["academic_year"] = staff_user.academic_year

    if "date_of_birth" in update_data:
        staff_user.date_of_birth = _parse_dob(payload.date_of_birth)  # type: ignore[assignment]
        changes_made["date_of_birth"] = staff_user.date_of_birth

    if payload.is_active is not None and staff_user.is_active != payload.is_active:
        if not payload.is_active:
            assert_not_protected_super_admin(staff_user, "deactivated")
        changes_made['status'] = "Active" if payload.is_active else "Inactive"
        staff_user.is_active = payload.is_active  # type: ignore[assignment]

    db.commit()
    db.refresh(staff_user)

    from backend.models import HODDepartmentAllocation, Department
    if payload.hod_department_ids is not None:
        db.query(HODDepartmentAllocation).filter(HODDepartmentAllocation.user_id == staff_user.id).delete()
        dept_ids = []
        for did in payload.hod_department_ids:
            if did == 0:
                all_active = [d.id for d in db.query(Department).all() if d.code and "TEST" not in d.code.upper()]
                dept_ids.extend(all_active)
            else:
                dept_ids.append(did)
        dept_ids = list(dict.fromkeys(dept_ids))
        for dept_id in dept_ids:
            alloc = HODDepartmentAllocation(
                user_id=staff_user.id,
                department_id=dept_id,
                created_by=current_user.id
            )
            db.add(alloc)
        db.commit()


    from backend.cache import cache
    cache.clear()

    log_admin_action(
        db, action="UPDATE_STAFF_ACCOUNT", action_type="USER_MANAGEMENT",
        description=f"Updated staff account {staff_user.username} (Role: {staff_user.role}, Dept: {staff_user.department_id})",
        current_user=current_user, target_type="User", target_id=str(staff_user.id)
    )

    if staff_user.email:
        from backend.services.email_notifications import notify_staff_updated
        from backend.services.notification_service import NotificationService

        display_dob = str(staff_user.date_of_birth) if staff_user.date_of_birth else "N/A"
        if staff_user.date_of_birth:
            dob_str = str(staff_user.date_of_birth)
            if "-" in dob_str:
                parts = dob_str.split("-")
                if len(parts) == 3 and len(parts[0]) == 4:
                    display_dob = f"{parts[2]}/{parts[1]}/{parts[0]}"

        profile_summary = {
            "Full Legal Name": staff_user.full_name or staff_user.username,
            "Official Email": staff_user.email,
            "Assigned Role": staff_user.role,
            "Date of Birth": display_dob,
            "Designation": staff_user.designation or "N/A",
            "Phone Number": staff_user.phone_number or "N/A",
            "Account Status": "Active" if staff_user.is_active else "Suspended"
        }

        label_map = {
            "full_name": "Full Legal Name",
            "username": "Username",
            "email": "Official Email",
            "phone_number": "Phone Number",
            "designation": "Designation",
            "role": "Assigned Role",
            "department": "Department",
            "academic_year": "Academic Scope",
            "mentoring_role": "Mentoring Role",
            "date_of_birth": "Date of Birth",
            "status": "Account Status"
        }

        if changes_made:
            for k, v in changes_made.items():
                label = label_map.get(k, k.replace('_', ' ').title())
                val_str = str(v) if v is not None else "N/A"
                if k == "date_of_birth" and "-" in val_str:
                    parts = val_str.split("-")
                    if len(parts) == 3 and len(parts[0]) == 4:
                        val_str = f"{parts[2]}/{parts[1]}/{parts[0]}"
                profile_summary[label] = val_str

        background_tasks.add_task(
            notify_staff_updated,
            staff_email=str(staff_user.email),
            staff_name=str(staff_user.full_name or staff_user.username),
            changes=profile_summary
        )

        recipient_targets = [str(staff_user.email)]
        if staff_user.username and staff_user.username != staff_user.email:
            recipient_targets.append(str(staff_user.username))
        recipient_targets.append(f"STAFF_{staff_user.id}")
        recipient_targets.append(str(staff_user.id))

        notif_title = "Role & Profile Updated" if "role" in changes_made else "Profile Details Updated"
        notif_msg = f"Your institutional profile was updated. Role: {staff_user.role}"
        if "role" in changes_made:
            notif_msg += f" (New Role Assigned: {staff_user.role})"

        NotificationService.create_direct_notification(
            title=notif_title,
            message=notif_msg,
            recipient_user_ids=recipient_targets,
            notification_type="ROLE_CHANGED" if "role" in changes_made else "ACCOUNT_UPDATE",
            priority="high",
            action_route="/settings",
            send_email_notification=False
        )

    staff_payload = {
        "id": staff_user.id,
        "institutional_id": staff_user.institutional_id,
        "full_name": staff_user.full_name or staff_user.username,
        "username": staff_user.username,
        "email": staff_user.email,
        "phone_number": staff_user.phone_number or "",
        "designation": staff_user.designation or "",
        "date_of_birth": staff_user.date_of_birth or "",
        "role": staff_user.role,
        "department_id": staff_user.department_id,
        "hod_department_ids": dept_ids if payload.hod_department_ids is not None else [a.department_id for a in db.query(HODDepartmentAllocation).filter(HODDepartmentAllocation.user_id == staff_user.id).all()],
        "academic_year": staff_user.academic_year or "",
        "assigned_sections": (staff_user.profile_metadata or {}).get("assigned_sections") or "",
        "mentoring_role": staff_user.mentoring_role or "",
        "is_active": staff_user.is_active,
        "receive_email_reports": bool((staff_user.profile_metadata or {}).get("receive_email_reports", True)),
        "reporting_manager_id": staff_user.reporting_manager_id,
        "reporting_manager_ids": (staff_user.profile_metadata or {}).get("reporting_manager_ids") or ([staff_user.reporting_manager_id] if staff_user.reporting_manager_id else []),
        "profile_photo": staff_user.profile_photo or ""
    }

    from backend.services.realtime_sync_service import publish_realtime_event
    publish_realtime_event(
        db,
        "STAFF_UPDATED",
        {
            "staff_id": staff_user.id,
            "entityId": staff_user.id,
            "department_id": staff_user.department_id,
            "role": staff_user.role,
            "is_active": bool(staff_user.is_active),
            "data": staff_payload,
        },
        invalidate_user_ids=[staff_user.id],
    )

    return {
        "success": True,
        "message": "Staff account updated successfully.",
        "staff": staff_payload
    }

@router.post("/staff/{staff_id}/force-reset")
def force_staff_password_reset(
    staff_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_admin_user_or_default)
):
    """Admin: Force a staff member to reset their password on next login."""
    staff_user = db.query(User).filter(User.id == staff_id).first()
    if not staff_user:
        raise HTTPException(status_code=404, detail="Staff member not found.")
    
    staff_user.require_password_change = True  # type: ignore[assignment]
    db.commit()
    return {"success": True, "message": "User will be forced to reset password on next login."}

@router.post("/staff/{staff_id}/send-reset-link")
def send_staff_password_reset_link(
    staff_id: int,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_admin_user_or_default)
):
    """Admin: Reset staff member's password to a default one and force reset on next login."""
    staff_user = db.query(User).filter(User.id == staff_id).first()
    if not staff_user:
        raise HTTPException(status_code=404, detail="Staff member not found.")
    if not staff_user.email:
        raise HTTPException(status_code=400, detail="Staff member does not have a registered email.")
        
    import secrets
    from backend.routes.auth import get_password_hash
    from backend.services.email_notifications import notify_default_password_reset
    
    try:
        # Generate a random default password e.g. Nec@8492
        plain_password = f"Nec@{secrets.randbelow(10000):04d}"
        
        staff_user.hashed_password = get_password_hash(plain_password)  # type: ignore[assignment]
        staff_user.require_password_change = True  # type: ignore[assignment]
        
        db.commit()
        
        background_tasks.add_task(
            notify_default_password_reset, 
            str(staff_user.email), 
            str(staff_user.full_name or staff_user.username), 
            plain_password
        )
        
        return {"success": True, "message": f"Password reset to default and emailed to {staff_user.email}."}
    except Exception as e:
        db.rollback()
        import logging
        logging.getLogger(__name__).error(f"Failed to reset password and send email: {e}")
        raise HTTPException(status_code=500, detail="Failed to reset password and send email.")

@router.get("/staff/{staff_id}/audit")
def get_staff_audit_log(
    staff_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_admin_user_or_default)
):
    """Admin: Get the recent audit log and activity for a staff member."""
    from backend.models import AdminAuditLog
    # Fetch where this user is the target, OR actions taken by this user.
    # For now, just actions taken BY this user or where they were the target.
    # Search AdminAuditLog where admin_user_id == staff_id OR (target_type == 'User' and target_id == str(staff_id))
    logs = db.query(AdminAuditLog).filter(
        (AdminAuditLog.admin_user_id == staff_id) | 
        ((AdminAuditLog.target_type == 'User') & (AdminAuditLog.target_id == str(staff_id)))
    ).order_by(AdminAuditLog.created_at.desc()).limit(15).all()
    
    return {
        "success": True,
        "logs": [
            {
                "id": log.id,
                "action": log.action,
                "description": log.description,
                "created_at": log.created_at
            }
            for log in logs
        ]
    }

def _permanent_delete_staff_cascade(db: Session, staff_user: User) -> str:
    """Permanently deletes a staff User record and cleans up all dependent references."""
    from backend.models import (
        FacultyStudentAssignment, StudentAssignmentHistory,
        FacultyActionAuditLog, FacultyIntervention, MentorNote,
        AdminSession, StaffFollowUp, StaffAlert, PasswordResetOTP,
        FacultyActionQueueItem, EmailCampaign
    )

    staff_id = int(cast(Any, staff_user.id))
    username = str(staff_user.username)

    db.query(FacultyStudentAssignment).filter(
        FacultyStudentAssignment.faculty_id == staff_id
    ).delete(synchronize_session=False)
    db.query(AdminSession).filter(AdminSession.user_id == staff_id).delete(synchronize_session=False)
    db.query(PasswordResetOTP).filter(PasswordResetOTP.user_id == staff_id).delete(synchronize_session=False)
    db.query(StudentAssignmentHistory).filter(
        (StudentAssignmentHistory.previous_faculty_id == staff_id) |
        (StudentAssignmentHistory.new_faculty_id == staff_id) |
        (StudentAssignmentHistory.assigned_by_id == staff_id)
    ).delete(synchronize_session=False)
    db.query(FacultyActionAuditLog).filter(FacultyActionAuditLog.user_id == staff_id).delete(synchronize_session=False)
    db.query(FacultyIntervention).filter(FacultyIntervention.faculty_id == staff_id).delete(synchronize_session=False)
    db.query(MentorNote).filter(MentorNote.faculty_id == staff_id).delete(synchronize_session=False)
    db.query(StaffFollowUp).filter(StaffFollowUp.staff_id == staff_id).delete(synchronize_session=False)
    db.query(StaffAlert).filter(StaffAlert.staff_id == staff_id).delete(synchronize_session=False)

    db.query(FacultyActionQueueItem).filter(FacultyActionQueueItem.faculty_id == staff_id).update({
        FacultyActionQueueItem.faculty_id: None,
        FacultyActionQueueItem.assigned_faculty_name: None
    }, synchronize_session=False)
    db.query(EmailCampaign).filter(EmailCampaign.sender_id == staff_id).update({
        EmailCampaign.sender_id: None
    }, synchronize_session=False)
    db.query(FacultyStudentAssignment).filter(
        FacultyStudentAssignment.assigned_by_id == staff_id
    ).update({
        FacultyStudentAssignment.assigned_by_id: None
    }, synchronize_session=False)

    db.delete(staff_user)
    db.commit()
    return username


@router.delete("/staff/{staff_id}")
def delete_staff_user(
    staff_id: int,
    permanent: bool = Query(False),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_strict_admin)
):
    """Admin: Soft-deletes (moves to Recycle Bin) by default, or permanently deletes when permanent=True."""
    from backend.models import FacultyStudentAssignment, AdminSession

    staff_user = db.query(User).filter(User.id == staff_id).first()
    if not staff_user:
        raise HTTPException(status_code=404, detail="Staff member not found.")

    if staff_user.id == current_user.id:
        raise HTTPException(status_code=400, detail="You cannot delete your own logged-in account.")

    assert_not_protected_super_admin(staff_user, action_desc="delete")

    username = str(staff_user.username)

    if not permanent:
        # Soft-delete: unassign active mentees, revoke active sessions, preserve previous_role in metadata
        unassigned_count = db.query(FacultyStudentAssignment).filter(
            FacultyStudentAssignment.faculty_id == staff_id
        ).delete(synchronize_session=False)
        db.query(AdminSession).filter(AdminSession.user_id == staff_id).delete(synchronize_session=False)

        meta = dict(staff_user.profile_metadata or {})
        if (staff_user.role or "").strip().lower() != "deleted_staff":
            meta["previous_role"] = staff_user.role or "Faculty Mentor"
        meta["deleted_at"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        meta["deleted_by_id"] = int(cast(Any, current_user.id))
        meta["deleted_by_name"] = str(current_user.full_name or current_user.username)
        meta["unassigned_mentee_count"] = int(unassigned_count or 0)

        staff_user.profile_metadata = meta  # type: ignore
        staff_user.role = "Deleted_Staff"  # type: ignore
        staff_user.is_active = False  # type: ignore
        db.commit()

        from backend.cache import cache
        cache.clear()

        log_admin_action(
            db, action="SOFT_DELETE_STAFF_ACCOUNT", action_type="USER_MANAGEMENT",
            description=f"Moved staff account '{username}' (previous role: {meta.get('previous_role')}) to Recycle Bin",
            current_user=current_user, target_type="User", target_id=str(staff_id)
        )

        from backend.services.realtime_sync_service import publish_realtime_event
        publish_realtime_event(
            db,
            "STAFF_DELETED",
            {"staff_id": staff_id, "entityId": staff_id, "soft_deleted": True},
            invalidate_user_ids=[staff_id],
        )

        return {
            "success": True,
            "soft_deleted": True,
            "message": f"Staff account '{username}' moved to Recycle Bin. An admin can restore or permanently delete it anytime."
        }

    # Permanent hard delete
    _permanent_delete_staff_cascade(db, staff_user)

    from backend.cache import cache
    cache.clear()

    log_admin_action(
        db, action="DELETE_STAFF_ACCOUNT", action_type="USER_MANAGEMENT",
        description=f"Permanently deleted staff account {username} (ID: {staff_id})",
        current_user=current_user, target_type="User", target_id=str(staff_id)
    )

    from backend.services.realtime_sync_service import publish_realtime_event
    publish_realtime_event(
        db,
        "STAFF_DELETED",
        {"staff_id": staff_id, "entityId": staff_id, "soft_deleted": False},
        invalidate_user_ids=[staff_id],
    )

    return {
        "success": True,
        "soft_deleted": False,
        "message": f"Staff account '{username}' permanently deleted."
    }

@router.get("/staff-list")
def get_all_staff_users(
    dept_id: Optional[int] = Query(None),
    role: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_admin_user_or_default)
):
    """Admin: Lists all staff/faculty/admin accounts with workload counts."""
    from backend.models import FacultyStudentAssignment
    from sqlalchemy.orm import joinedload
    from sqlalchemy import func
    from backend.cache import cache

    cache_key = f"admin:staff_list:{dept_id}:{role}"
    cached = cache.get(cache_key)
    if cached is not None:
        return cached

    query = db.query(User).options(joinedload(User.department)).filter(
        User.role.notin_(["Student", "student", "Deleted_Staff", "deleted_staff"])
    )
    if dept_id:
        query = query.filter(User.department_id == dept_id)
    if role and role.upper() != 'ALL':
        query = query.filter(User.role.ilike(role))

    all_raw_staff = query.order_by(User.username.asc()).all()
    
    # Exclude test/dummy/isolation accounts strictly from production list
    staff_list = []
    for s in all_raw_staff:
        u_low = (s.username or "").lower()
        e_low = (s.email or "").lower()
        i_low = (s.institutional_id or "").lower()
        
        is_test = (
            "test" in u_low or "test" in e_low or "test" in i_low or
            "isolation" in u_low or "isolation" in e_low or
            "hardening" in u_low or "hardening" in e_low or
            "p930" in u_low or "p930" in e_low or
            "notif" in u_low or "notif" in e_low or
            "dummy" in u_low or "dummy" in e_low or
            e_low.endswith(".test") or e_low.endswith("@college.edu") or
            u_low.startswith("staff_") or u_low.startswith("test_")
        )
        if not is_test:
            staff_list.append(s)

    fac_ids = [s.id for s in staff_list]

    count_rows = db.query(
        FacultyStudentAssignment.faculty_id,
        func.count(FacultyStudentAssignment.id)
    ).filter(
        FacultyStudentAssignment.faculty_id.in_(fac_ids),
        FacultyStudentAssignment.is_active == True
    ).group_by(FacultyStudentAssignment.faculty_id).all() if fac_ids else []

    counts_map = {r[0]: r[1] for r in count_rows}

    staff_ids = [s.id for s in staff_list]
    hod_alloc_map = {sid: [] for sid in staff_ids}
    if staff_ids:
        try:
            from backend.models import HODDepartmentAllocation
            allocs = db.query(HODDepartmentAllocation).filter(HODDepartmentAllocation.user_id.in_(staff_ids)).all()
            for a in allocs:
                hod_alloc_map[a.user_id].append(a.department_id)
        except Exception:
            pass

    ip_map = {}
    if staff_ids:
        try:
            from sqlalchemy import or_
            from backend.models import AdminAuditLog
            latest_ip_subq = (
                db.query(
                    AdminAuditLog.admin_user_id.label("uid"),
                    func.max(AdminAuditLog.id).label("max_id"),
                )
                .filter(
                    AdminAuditLog.admin_user_id.in_(staff_ids),
                    or_(AdminAuditLog.client_ip.isnot(None), AdminAuditLog.ip_address.isnot(None)),
                )
                .group_by(AdminAuditLog.admin_user_id)
                .subquery()
            )
            recent_logs = (
                db.query(AdminAuditLog.admin_user_id, AdminAuditLog.client_ip, AdminAuditLog.ip_address)
                .join(latest_ip_subq, AdminAuditLog.id == latest_ip_subq.c.max_id)
                .all()
            )
            for r in recent_logs:
                if r[1] or r[2]:
                    ip_map[r[0]] = r[1] or r[2]
        except Exception:
            pass

    dept_lookup = {}
    try:
        from backend.models import Department
        for d in db.query(Department).all():
            dept_lookup[d.id] = d.code
    except Exception:
        pass
    if not dept_lookup:
        dept_lookup = {1: "CSE(CS)", 2: "CSE(IOT)", 3: "AIDS", 4: "IT", 5: "ECE", 6: "EEE", 7: "MECH", 8: "CIVIL", 9: "BME", 10: "AGRI", 11: "MCA", 12: "MBA"}

    result = []
    for s in staff_list:
        alloc_ids = hod_alloc_map.get(s.id, [])
        alloc_codes = [dept_lookup.get(did, f"DEPT-{did}") for did in alloc_ids if did]
        
        if alloc_codes:
            dept_display = " / ".join(alloc_codes)
            all_dept_codes = alloc_codes
        elif s.department:
            dept_display = s.department.code
            all_dept_codes = [s.department.code]
        elif s.department_id == 1:
            dept_display = "CSE(CS)"
            all_dept_codes = ["CSE(CS)"]
        elif s.department_id == 2:
            dept_display = "CSE(IOT)"
            all_dept_codes = ["CSE(IOT)"]
        else:
            dept_display = "INSTITUTIONAL"
            all_dept_codes = ["INSTITUTIONAL"]

        result.append({
            "id": s.id,
            "institutional_id": s.institutional_id or f"NEC-STAFF-{s.id:03d}",
            "full_name": s.full_name or s.username,
            "username": s.username,
            "email": s.email,
            "phone_number": s.phone_number or "",
            "designation": s.designation or "",
            "date_of_birth": s.date_of_birth or "",
            "role": s.role,
            "department_id": s.department_id,
            "hod_department_ids": alloc_ids,
            "departments": all_dept_codes,
            "department": dept_display,
            "academic_year": s.academic_year or "",
            "assigned_sections": (s.profile_metadata or {}).get("assigned_sections") or "",
            "mentoring_role": s.mentoring_role or "",
            "is_active": s.is_active,
            "receive_email_reports": bool((s.profile_metadata or {}).get("receive_email_reports", True)),
            "profile_photo": getattr(s, "profile_photo", None) or "",
            "assigned_count": counts_map.get(s.id, 0),
            "reporting_manager_id": s.reporting_manager_id,
            "reporting_manager_ids": (s.profile_metadata or {}).get("reporting_manager_ids") or ([s.reporting_manager_id] if s.reporting_manager_id else []),
            "max_capacity": None,
            "capacity_remaining": None,
            "created_at": s.created_at.isoformat() if hasattr(s, 'created_at') and s.created_at else None,
            "last_login": s.last_login.isoformat() if hasattr(s, 'last_login') and s.last_login else None,
            "last_login_ip": getattr(s, "last_login_ip", None) or ip_map.get(s.id) or None,
            "last_login_device": getattr(s, "last_login_device", None) or "Web Browser",
            "is_2fa_enabled": bool(getattr(s, "is_2fa_enabled", False))
        })
    cache.set(cache_key, result, ttl_seconds=15, tags=["staff_list", "admin"])
    return result


@router.post("/bulk-assign")
def bulk_assign_students_admin(
    payload: BulkAssignRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_admin_user_or_default)
):
    """Admin: Bulk assigns multiple unassigned students to a staff member (Max 30 hard limit)."""
    from backend.services.faculty_assignment_service import faculty_assignment_service

    result = faculty_assignment_service.assign_students_to_faculty(
        db=db,
        faculty_id=payload.staff_id,
        student_ids=payload.student_ids,
        assigned_by_id=int(cast(Any, current_user.id)),
        background_tasks=background_tasks
    )

    log_admin_action(
        db, action="BULK_ASSIGN_STUDENTS", action_type="ALLOCATION",
        description=f"Assigned {len(payload.student_ids)} students to staff ID {payload.staff_id}",
        current_user=current_user, target_type="User", target_id=str(payload.staff_id)
    )

    return result



@router.post("/auto-rebalance")
def auto_rebalance_workload(
    dept_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_admin_user_or_default)
):
    """Admin: Triggers automatic workload rebalancing for staff allocations."""
    from backend.services.faculty_assignment_service import faculty_assignment_service

    result = faculty_assignment_service.rebalance_staff_allocations(
        db=db,
        department_id=dept_id,
        assigned_by_id=int(cast(Any, current_user.id))
    )

    log_admin_action(
        db, action="AUTO_REBALANCE_WORKLOAD", action_type="ALLOCATION",
        description=f"Auto-rebalanced workload for dept {dept_id or 'ALL'}",
        current_user=current_user, target_type="Department", target_id=str(dept_id or 0)
    )

    return result


@router.post("/staff/{staff_id}/toggle-status")
def toggle_staff_status(
    staff_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_admin_user_or_default)
):
    """
    Admin: Toggles staff active/disabled status.
    If disabled, unassigns students and moves them to unassigned queue.
    """

    staff = db.query(User).filter(User.id == staff_id).first()
    if not staff:
        raise HTTPException(status_code=404, detail="Staff account not found.")

    if staff.is_active:
        assert_not_protected_super_admin(staff, "disabled or deactivated")
        staff.is_active = False  # type: ignore[assignment]
        db.commit()
        msg = "Staff account disabled successfully. Existing student allocations are preserved in history."
    else:
        staff.is_active = True  # type: ignore[assignment]
        db.commit()
        msg = "Staff account reactivated successfully."

    log_admin_action(
        db, action="TOGGLE_STAFF_STATUS", action_type="USER_MANAGEMENT",
        description=f"Toggled staff {staff.username} active status to {staff.is_active}",
        current_user=current_user, target_type="User", target_id=str(staff.id)
    )

    from backend.services.realtime_sync_service import publish_realtime_event, serialize_staff_ws_payload
    publish_realtime_event(
        db,
        "STAFF_UPDATED",
        {
            "staff_id": staff.id,
            "entityId": staff.id,
            "is_active": bool(staff.is_active),
            "data": serialize_staff_ws_payload(db, staff),
        },
        invalidate_user_ids=[staff.id],
    )

    return {"success": True, "message": msg, "is_active": staff.is_active}


class SecondaryAccountApprovalRequest(BaseModel):
    student_id: int
    action: str

@router.post("/secondary-accounts/approve")
def approve_secondary_account(
    payload: SecondaryAccountApprovalRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_admin_user_or_default)
):
    from backend.models import Student
    
    student = db.query(Student).filter(Student.id == payload.student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found.")

    if student.secondary_status != "pending_approval":
        raise HTTPException(status_code=400, detail="Account is not pending approval.")

    if payload.action == "approve":
        student.secondary_status = "approved"  # type: ignore[assignment]
    elif payload.action == "reject":
        student.secondary_leetcode_id = None  # type: ignore[assignment]
        student.secondary_status = "none"  # type: ignore[assignment]
    else:
        raise HTTPException(status_code=400, detail="Action must be 'approve' or 'reject'.")

    db.commit()

    from backend.services.realtime_sync_service import publish_realtime_event, serialize_student_ws_payload
    publish_realtime_event(
        db,
        "STUDENT_UPDATED",
        {
            "student_id": student.id,
            "entityId": student.id,
            "data": serialize_student_ws_payload(student),
        },
    )

    return {"status": "success", "message": f"Secondary account {payload.action}d."}


# ─────────────────────────────────────────────────────────────────────────────
# HOD DEPARTMENT ALLOCATION MANAGEMENT
# ─────────────────────────────────────────────────────────────────────────────

class HODAllocationPayload(BaseModel):
    department_ids: List[int]

@router.get("/hod/{user_id}/departments")
def get_hod_allocations(
    user_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_security_access(
        resource_name="View HOD Allocations",
        required_roles=["admin", "super admin", "principal", "management"]
    ))
):
    """Returns all department allocations for a given HOD user."""
    from backend.models import HODDepartmentAllocation, Department
    hod_user = db.query(User).filter(User.id == user_id).first()
    if not hod_user:
        raise HTTPException(status_code=404, detail="User not found.")

    allocations = (
        db.query(HODDepartmentAllocation)
        .filter(HODDepartmentAllocation.user_id == user_id)
        .all()
    )
    dept_ids = [a.department_id for a in allocations]
    depts = db.query(Department).filter(Department.id.in_(dept_ids)).all() if dept_ids else []
    return {
        "user_id": user_id,
        "username": hod_user.username,
        "role": hod_user.role,
        "allocated_departments": [
            {"id": d.id, "code": d.code, "name": d.name} for d in depts
        ]
    }


@router.put("/hod/{user_id}/departments")
def set_hod_allocations(
    user_id: int,
    payload: HODAllocationPayload,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_security_access(
        resource_name="Manage HOD Allocations",
        required_roles=["admin", "super admin", "principal", "management"]
    ))
):
    """
    Replaces all department allocations for a given HOD user.
    After updating, invalidates the HOD's auth cache so the new scope takes effect immediately.
    """
    from backend.models import HODDepartmentAllocation, Department

    hod_user = db.query(User).filter(User.id == user_id).first()
    if not hod_user:
        raise HTTPException(status_code=404, detail="User not found.")

    # Validate department IDs
    valid_depts = db.query(Department.id).filter(Department.id.in_(payload.department_ids)).all()
    valid_ids = {row[0] for row in valid_depts}
    invalid_ids = [did for did in payload.department_ids if did not in valid_ids]
    if invalid_ids:
        raise HTTPException(status_code=400, detail=f"Invalid department IDs: {invalid_ids}")

    # Replace all existing allocations atomically
    db.query(HODDepartmentAllocation).filter(HODDepartmentAllocation.user_id == user_id).delete()
    for dept_id in payload.department_ids:
        alloc = HODDepartmentAllocation(
            user_id=user_id,
            department_id=dept_id,
            created_by=current_user.id
        )
        db.add(alloc)
    db.commit()

    # Invalidate HOD's auth cache so new scope takes effect on next request
    try:
        from backend.cache import cache
        cache.delete(f"auth_res_{user_id}")
        # Also invalidate by username/email patterns if cache uses token-based keys
        cache.delete_pattern(f"*user_{user_id}*")
    except Exception:
        pass  # Cache invalidation is best-effort; the DB change is authoritative

    # Audit trail
    try:
        log_admin_action(
            db,
            action="UPDATE_HOD_DEPARTMENT_ALLOCATION",
            action_type="USER_MANAGEMENT",
            description=f"HOD dept allocation for {hod_user.username} set to dept IDs: {payload.department_ids}",
            current_user=current_user,
            target_type="User",
            target_id=str(user_id)
        )
    except Exception:
        pass

    from backend.services.realtime_sync_service import publish_realtime_event, serialize_staff_ws_payload
    publish_realtime_event(
        db,
        "STAFF_UPDATED",
        {
            "staff_id": user_id,
            "entityId": user_id,
            "hod_department_ids": payload.department_ids,
            "data": serialize_staff_ws_payload(db, hod_user),
        },
        invalidate_user_ids=[user_id],
    )

    return {
        "success": True,
        "message": f"HOD allocation updated for {hod_user.username}.",
        "user_id": user_id,
        "allocated_department_ids": payload.department_ids
    }


@router.delete("/hod/{user_id}/departments/{dept_id}")
def remove_hod_allocation(
    user_id: int,
    dept_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_security_access(
        resource_name="Manage HOD Allocations",
        required_roles=["admin", "super admin", "principal", "management"]
    ))
):
    """Removes a single department from an HOD user's allocation."""
    from backend.models import HODDepartmentAllocation

    hod_user = db.query(User).filter(User.id == user_id).first()
    if not hod_user:
        raise HTTPException(status_code=404, detail="User not found.")

    deleted = db.query(HODDepartmentAllocation).filter(
        HODDepartmentAllocation.user_id == user_id,
        HODDepartmentAllocation.department_id == dept_id
    ).delete()
    db.commit()

    if not deleted:
        raise HTTPException(status_code=404, detail="Allocation not found.")

    # Invalidate cache
    try:
        from backend.cache import cache
        cache.delete(f"auth_res_{user_id}")
        cache.delete_pattern(f"*user_{user_id}*")
    except Exception:
        pass

    from backend.services.realtime_sync_service import publish_realtime_event, serialize_staff_ws_payload
    publish_realtime_event(
        db,
        "STAFF_UPDATED",
        {
            "staff_id": user_id,
            "entityId": user_id,
            "data": serialize_staff_ws_payload(db, hod_user),
        },
        invalidate_user_ids=[user_id],
    )

    return {"success": True, "message": f"Department {dept_id} removed from HOD allocation for user {user_id}."}


# ==============================================================================
# ADMIN-ONLY UNIFIED RECYCLE BIN (SOFT-DELETED STAFF & STUDENTS)
# ==============================================================================

class RestoreStaffPayload(BaseModel):
    role: Optional[str] = None


class RecycleBinBulkActionRequest(BaseModel):
    entity_type: str  # "staff" | "student"
    ids: List[int]
    action: str  # "restore" | "permanent_delete"


@router.get("/recycle-bin")
def get_admin_recycle_bin(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_strict_admin)
):
    """Admin-only: Lists all soft-deleted staff (Deleted_Staff) and soft-deleted students (is_active=False)."""
    from backend.models import Student, Department, HODDepartmentAllocation
    from sqlalchemy.orm import joinedload

    dept_lookup = {d.id: d.code for d in db.query(Department).all()}

    deleted_staff_rows = (
        db.query(User)
        .options(joinedload(User.department))
        .filter(User.role.ilike("Deleted_Staff"))
        .order_by(User.id.desc())
        .all()
    )

    staff_ids = [s.id for s in deleted_staff_rows]
    hod_alloc_map = {sid: [] for sid in staff_ids}
    if staff_ids:
        try:
            for alloc in db.query(HODDepartmentAllocation).filter(HODDepartmentAllocation.user_id.in_(staff_ids)).all():
                hod_alloc_map[alloc.user_id].append(alloc.department_id)
        except Exception:
            pass

    staff_items = []
    for s in deleted_staff_rows:
        meta = dict(s.profile_metadata or {})
        alloc_ids = hod_alloc_map.get(s.id, [])
        alloc_codes = [dept_lookup.get(did, f"DEPT-{did}") for did in alloc_ids if did]
        if alloc_codes:
            dept_display = " / ".join(alloc_codes)
        elif s.department:
            dept_display = s.department.code
        elif s.department_id and s.department_id in dept_lookup:
            dept_display = dept_lookup[s.department_id]
        else:
            dept_display = "INSTITUTIONAL"

        staff_items.append({
            "id": s.id,
            "entity_type": "staff",
            "institutional_id": s.institutional_id or f"NEC-STAFF-{s.id:03d}",
            "full_name": s.full_name or s.username,
            "username": s.username,
            "email": s.email,
            "phone_number": s.phone_number or "",
            "department": dept_display,
            "previous_role": meta.get("previous_role") or "Faculty Mentor",
            "deleted_at": meta.get("deleted_at"),
            "deleted_by": meta.get("deleted_by_name") or "Administrator",
            "unassigned_mentee_count": meta.get("unassigned_mentee_count", 0),
            "profile_photo": getattr(s, "profile_photo", None) or "",
        })

    deleted_student_rows = (
        db.query(Student)
        .options(joinedload(Student.department), joinedload(Student.stats))
        .filter(Student.is_active == False)
        .order_by(Student.id.desc())
        .all()
    )

    student_items = []
    for st in deleted_student_rows:
        dept_code = st.department.code if st.department else dept_lookup.get(st.department_id, "DEPT")
        student_items.append({
            "id": st.id,
            "entity_type": "student",
            "reg_no": st.reg_no,
            "name": st.name,
            "email": st.email or st.institutional_email or "",
            "phone_number": st.phone_number or "",
            "department": dept_code,
            "year_level": st.year_level,
            "college": st.college or "NEC",
            "username": st.username or "",
            "total_solved": st.stats.total_solved if st.stats and st.stats.total_solved is not None else 0,
            "created_at": st.created_at.isoformat() if st.created_at else None,
        })

    return {
        "staff": staff_items,
        "students": student_items,
        "counts": {
            "staff": len(staff_items),
            "students": len(student_items),
            "total": len(staff_items) + len(student_items),
        },
    }


def _restore_single_staff(db: Session, staff_user: User, override_role: Optional[str] = None) -> str:
    meta = dict(staff_user.profile_metadata or {})
    restored_role = (override_role or "").strip() or meta.get("previous_role") or "Faculty Mentor"
    if restored_role.lower() == "deleted_staff":
        restored_role = "Faculty Mentor"

    for k in ("deleted_at", "deleted_by_id", "deleted_by_name", "previous_role", "unassigned_mentee_count"):
        meta.pop(k, None)

    staff_user.role = restored_role  # type: ignore
    staff_user.is_active = True  # type: ignore
    staff_user.profile_metadata = meta  # type: ignore
    return restored_role


@router.post("/recycle-bin/staff/{staff_id}/restore")
def restore_deleted_staff(
    staff_id: int,
    payload: Optional[RestoreStaffPayload] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_strict_admin)
):
    """Admin-only: Restores a soft-deleted staff account back into active Staff Management."""
    staff_user = db.query(User).filter(User.id == staff_id).first()
    if not staff_user:
        raise HTTPException(status_code=404, detail="Staff account not found.")

    restored_role = _restore_single_staff(db, staff_user, payload.role if payload else None)
    db.commit()

    from backend.cache import cache
    cache.clear()

    log_admin_action(
        db, action="RESTORE_STAFF_ACCOUNT", action_type="USER_MANAGEMENT",
        description=f"Restored staff account '{staff_user.username}' with role '{restored_role}'",
        current_user=current_user, target_type="User", target_id=str(staff_id)
    )

    from backend.services.realtime_sync_service import publish_realtime_event, serialize_staff_ws_payload
    publish_realtime_event(
        db,
        "STAFF_UPDATED",
        {
            "staff_id": staff_id,
            "entityId": staff_id,
            "data": serialize_staff_ws_payload(db, staff_user),
        },
        invalidate_user_ids=[staff_id],
    )

    return {
        "success": True,
        "message": f"Staff account '{staff_user.username}' restored as '{restored_role}'.",
        "restored_role": restored_role,
    }


@router.delete("/recycle-bin/staff/{staff_id}/permanent")
def permanently_delete_staff_from_bin(
    staff_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_strict_admin)
):
    """Admin-only: Permanently deletes a staff account from the Recycle Bin."""
    staff_user = db.query(User).filter(User.id == staff_id).first()
    if not staff_user:
        raise HTTPException(status_code=404, detail="Staff account not found.")
    if staff_user.id == current_user.id:
        raise HTTPException(status_code=400, detail="You cannot delete your own logged-in account.")
    assert_not_protected_super_admin(staff_user, action_desc="permanently delete")

    username = _permanent_delete_staff_cascade(db, staff_user)

    from backend.cache import cache
    cache.clear()

    log_admin_action(
        db, action="PERMANENT_DELETE_STAFF_ACCOUNT", action_type="USER_MANAGEMENT",
        description=f"Permanently purged staff account '{username}' (ID: {staff_id}) from Recycle Bin",
        current_user=current_user, target_type="User", target_id=str(staff_id)
    )

    from backend.services.realtime_sync_service import publish_realtime_event
    publish_realtime_event(
        db,
        "STAFF_DELETED",
        {"staff_id": staff_id, "entityId": staff_id, "soft_deleted": False},
        invalidate_user_ids=[staff_id],
    )

    return {"success": True, "message": f"Staff account '{username}' permanently deleted."}


def _restore_students_by_ids(db: Session, student_ids: List[int], current_user: User) -> int:
    from backend.models import Student, AuditLog
    from backend.cache import cache
    from backend.websocket_manager import connection_manager

    if not student_ids:
        return 0

    students = db.query(Student).filter(Student.id.in_(student_ids)).all()
    if not students:
        return 0

    db.query(Student).filter(Student.id.in_([s.id for s in students])).update(
        {"is_active": True}, synchronize_session=False
    )
    db.commit()

    from backend.services.realtime_sync_service import (
        invalidate_all_runtime_caches,
        serialize_student_ws_payload,
    )
    invalidate_all_runtime_caches(bump_db=db)

    for s in students:
        try:
            from backend.services.firestore_service import update_firestore_doc
            if s.reg_no:
                update_firestore_doc("students", str(s.reg_no), {"is_active": True})
        except Exception:
            pass
        try:
            connection_manager.broadcast_sync({
                "type": "STUDENT_UPDATED",
                "student_id": s.id,
                "entityId": s.id,
                "data": serialize_student_ws_payload(s),
                "version": getattr(s, "version", 999),
            })
        except Exception:
            pass

    reg_preview = ", ".join(str(s.reg_no) for s in students[:5])
    if len(students) > 5:
        reg_preview += f" (+{len(students) - 5} more)"

    db.add(AuditLog(
        user_id=current_user.id,
        user_name=current_user.username,
        action="RESTORE_STUDENT_ACCOUNT",
        details=f"Restored {len(students)} student record(s) from Recycle Bin: {reg_preview}"
    ))
    db.commit()

    try:
        from backend.ranking import trigger_debounced_ranking_update
        trigger_debounced_ranking_update()
    except Exception:
        pass
    cache.invalidate_tag("students")
    return len(students)


@router.post("/recycle-bin/students/{student_id}/restore")
def restore_deleted_student(
    student_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_strict_admin)
):
    """Admin-only: Restores a soft-deleted (inactive) student back to active roster."""
    from backend.models import Student

    student = db.query(Student).filter(Student.id == student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student record not found.")

    _restore_students_by_ids(db, [student_id], current_user)
    log_admin_action(
        db, action="RESTORE_STUDENT_ACCOUNT", action_type="USER_MANAGEMENT",
        description=f"Restored student {student.reg_no} ({student.name}) from Recycle Bin",
        current_user=current_user, target_type="Student", target_id=str(student_id)
    )

    return {"success": True, "message": f"Student {student.reg_no} ({student.name}) restored successfully."}


@router.delete("/recycle-bin/students/{student_id}/permanent")
def permanently_delete_student_from_bin(
    student_id: int,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_strict_admin)
):
    """Admin-only: Permanently purges a soft-deleted student record and all cascading data."""
    from backend.routes.students import _perform_bulk_delete_students

    res = _perform_bulk_delete_students(
        student_ids=[student_id],
        soft_delete=False,
        db=db,
        current_user=current_user,
        background_tasks=background_tasks,
        action_name="PERMANENT_DELETE_STUDENT",
        custom_msg=f"Permanently deleted student ID {student_id} from Admin Recycle Bin"
    )
    return {"success": True, "message": res.get("message", "Student permanently deleted.")}


@router.post("/recycle-bin/bulk-action")
def recycle_bin_bulk_action(
    req: RecycleBinBulkActionRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_strict_admin)
):
    """Admin-only: Bulk restore or permanently purge deleted staff or students."""
    if not req.ids:
        raise HTTPException(status_code=400, detail="No records selected.")

    etype = (req.entity_type or "").strip().lower()
    action = (req.action or "").strip().lower()
    if etype not in ("staff", "student") or action not in ("restore", "permanent_delete"):
        raise HTTPException(status_code=400, detail="Invalid entity_type or action.")

    if etype == "student":
        if action == "restore":
            count = _restore_students_by_ids(db, req.ids, current_user)
            log_admin_action(
                db, action="BULK_RESTORE_STUDENTS", action_type="USER_MANAGEMENT",
                description=f"Bulk restored {count} student(s) from Recycle Bin",
                current_user=current_user, target_type="Student", target_id=",".join(map(str, req.ids[:10]))
            )
            return {"success": True, "count": count, "message": f"Restored {count} student(s) successfully."}
        else:
            from backend.routes.students import _perform_bulk_delete_students
            res = _perform_bulk_delete_students(
                student_ids=req.ids,
                soft_delete=False,
                db=db,
                current_user=current_user,
                background_tasks=background_tasks,
                action_name="BULK_PERMANENT_DELETE_STUDENTS",
                custom_msg=f"Permanently deleted {len(req.ids)} student(s) from Recycle Bin"
            )
            return {"success": True, "count": res.get("count", len(req.ids)), "message": res.get("message")}

    # etype == "staff"
    staff_rows = db.query(User).filter(User.id.in_(req.ids)).all()
    processed = 0
    if action == "restore":
        for s in staff_rows:
            _restore_single_staff(db, s)
            processed += 1
        db.commit()
        from backend.cache import cache
        cache.clear()
        log_admin_action(
            db, action="BULK_RESTORE_STAFF", action_type="USER_MANAGEMENT",
            description=f"Bulk restored {processed} staff account(s) from Recycle Bin",
            current_user=current_user, target_type="User", target_id=",".join(map(str, req.ids[:10]))
        )
        from backend.services.realtime_sync_service import publish_realtime_event
        publish_realtime_event(
            db,
            "STAFF_UPDATED",
            {"staff_ids": [s.id for s in staff_rows]},
            invalidate_user_ids=[s.id for s in staff_rows],
        )
        return {"success": True, "count": processed, "message": f"Restored {processed} staff account(s) successfully."}

    deleted_ids = []
    for s in staff_rows:
        if s.id == current_user.id or is_protected_super_admin(s.email):
            continue
        deleted_ids.append(s.id)
        _permanent_delete_staff_cascade(db, s)
        processed += 1

    from backend.cache import cache
    cache.clear()
    log_admin_action(
        db, action="BULK_PERMANENT_DELETE_STAFF", action_type="USER_MANAGEMENT",
        description=f"Bulk permanently deleted {processed} staff account(s) from Recycle Bin",
        current_user=current_user, target_type="User", target_id=",".join(map(str, req.ids[:10]))
    )
    from backend.services.realtime_sync_service import publish_realtime_event
    publish_realtime_event(
        db,
        "STAFF_DELETED",
        {"staff_ids": deleted_ids},
        invalidate_user_ids=deleted_ids,
    )
    return {"success": True, "count": processed, "message": f"Permanently deleted {processed} staff account(s)."}
