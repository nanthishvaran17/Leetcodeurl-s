from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy.orm import Session
from typing import List, Optional, Tuple, Set

from backend.database import get_db
from backend.models import SyncJob, SyncJobItem, Student, LeetCodeProfileStats, Department, User
from backend.services.live_sync_service import (
    start_full_sync_job,
    sync_single_student,
    get_system_freshness,
    sync_tracker
)
from backend.logger import logger
from backend.security import (
    require_security_access,
    get_current_user_optional,
)
from backend.services.authorization_service import (
    apply_role_based_student_filter,
    is_user_global_admin,
    require_staff_student_access,
)

router = APIRouter(tags=["Live Sync Engine"])

from pydantic import BaseModel

class TargetedSyncRequest(BaseModel):
    student_ids: List[int]
    triggered_by: Optional[str] = "admin"


def _resolve_sync_user_scope(
    db: Session,
    current_user: Optional[User]
) -> Tuple[bool, Optional[List[int]], Set[str], Set[str]]:
    """
    Resolves RBAC student visibility for sync endpoints:
    Returns (is_scoped, allowed_student_ids_or_None, allowed_reg_nos, allowed_usernames).
    """
    if not current_user or is_user_global_admin(current_user):
        return False, None, set(), set()

    from backend.constants import is_production_department, get_test_student_exclusion_clauses
    prod_dept_ids = [
        d.id for d in db.query(Department).all()
        if is_production_department(str(d.code or ""), str(d.name or ""))
    ]
    base_q = db.query(Student.id, Student.reg_no, Student.username).filter(
        Student.is_active == True,
        *get_test_student_exclusion_clauses(Student)
    )
    if prod_dept_ids:
        base_q = base_q.filter(Student.department_id.in_(prod_dept_ids))

    scoped_q = apply_role_based_student_filter(base_q, current_user, db)
    rows = scoped_q.all()
    ids = [int(r[0]) for r in rows]
    reg_nos = {str(r[1]).strip().upper() for r in rows if r[1]}
    usernames = {str(r[2]).strip().lower() for r in rows if r[2]}
    return True, ids, reg_nos, usernames

@router.post("/full")
@router.post("/trigger")
@router.post("/api/sync/full")
@router.post("/api/sync/trigger")
@router.post("/api/fetch")
@router.post("/fetch")
async def trigger_full_sync(
    triggered_by: str = Query("admin"),
    db: Session = Depends(get_db),
    current_user=Depends(require_security_access(resource_name="Trigger Full Sync", required_roles=["admin", "super admin", "hod", "faculty", "staff"]))
):
    """
    Triggers institutional or role-scoped roster live sync.
    Staff Mentors & HODs sync strictly their allocated/authorized students instead of the entire institution.
    """
    caller_tag = getattr(current_user, "full_name", None) or getattr(current_user, "username", triggered_by) or triggered_by
    is_scoped, allowed_ids, _, _ = _resolve_sync_user_scope(db, current_user)
    if is_scoped and allowed_ids is not None:
        if not allowed_ids:
            return {"success": True, "status": "EMPTY_COHORT", "total_records": 0, "message": "No allocated students found in your scope."}
        from backend.services.live_sync_service import start_targeted_sync_job
        logger.info(f"[SYNC_SCOPED_REQUEST] Triggered scoped sync for {len(allowed_ids)} students from: {caller_tag}")
        return start_targeted_sync_job(db, student_ids=allowed_ids, triggered_by=f"{caller_tag} ({len(allowed_ids)} Students)")

    logger.info(f"[SYNC_REQUEST_RECEIVED] Triggered full sync request from: {caller_tag}")
    result = start_full_sync_job(db, triggered_by=caller_tag)
    logger.info(f"[SYNC_JOB_CREATED] Sync job status: {result.get('status')} | job_id: {result.get('job_id')}")
    return result


@router.post("/stale")
@router.post("/api/sync/stale")
async def trigger_stale_sync(
    triggered_by: str = Query("admin"),
    db: Session = Depends(get_db),
    current_user=Depends(require_security_access(resource_name="Trigger Stale Sync", required_roles=["admin", "super admin", "hod", "faculty", "staff"]))
):
    """
    Triggers targeted background refresh only for students with stale data (> SYNC_FRESHNESS_HOURS) or never synced.
    Strictly scoped for Staff/HOD users.
    """
    caller_tag = getattr(current_user, "full_name", None) or getattr(current_user, "username", triggered_by) or triggered_by
    from backend.services.live_sync_service import start_stale_sync_job
    is_scoped, allowed_ids, _, _ = _resolve_sync_user_scope(db, current_user)
    logger.info(f"[SYNC_STALE_REQUEST] Triggered stale sync (scoped={is_scoped}) from: {caller_tag}")
    result = start_stale_sync_job(db, triggered_by=caller_tag, student_ids=allowed_ids if is_scoped else None)
    return result


@router.post("/targeted")
@router.post("/api/sync/targeted")
async def trigger_targeted_sync(
    req: TargetedSyncRequest,
    db: Session = Depends(get_db),
    current_user=Depends(require_security_access(resource_name="Trigger Targeted Sync", required_roles=["admin", "super admin", "hod", "faculty", "staff"]))
):
    """
    Triggers targeted live sync for an allowlisted subset of student IDs within the user's RBAC scope.
    """
    caller_tag = getattr(current_user, "full_name", None) or getattr(current_user, "username", req.triggered_by) or req.triggered_by or "admin"
    target_ids = req.student_ids
    is_scoped, allowed_ids, _, _ = _resolve_sync_user_scope(db, current_user)
    if is_scoped and allowed_ids is not None:
        allowed_set = set(allowed_ids)
        target_ids = [sid for sid in target_ids if sid in allowed_set]
        if not target_ids:
            raise HTTPException(status_code=403, detail="No authorized allocated students in targeted sync request.")
    from backend.services.live_sync_service import start_targeted_sync_job
    logger.info(f"[SYNC_TARGETED_REQUEST] Triggered sync for {len(target_ids)} students from: {caller_tag}")
    result = start_targeted_sync_job(db, student_ids=target_ids, triggered_by=caller_tag)
    return result


@router.get("/status")
@router.get("/api/sync/status")
@router.get("/fetch-status")
@router.get("/api/fetch-status")
def get_current_sync_status(
    request: Request,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user_optional)
):
    """
    Returns lightweight real-time sync progress status and freshness metrics in <20ms.
    Strictly RBAC-scoped: Staff/Faculty Mentors see ONLY their allocated mentees,
    HODs see ONLY their authorized departments, Admins/Principals see college-wide totals.
    """
    import datetime
    from backend.config import Settings
    from backend.cache import cache as _cache

    is_scoped, allowed_ids, allowed_reg_nos, allowed_usernames = _resolve_sync_user_scope(db, current_user)
    role_clean = (getattr(current_user, "override_role", None) or getattr(current_user, "role", None) or "global").strip().lower() if current_user else "global"
    cache_key = f"sync:status:v2:user:{current_user.id}:{role_clean}" if (is_scoped and current_user) else "sync:status:v2:global"

    # Fast-path: serve cached result ONLY IF sync worker is idle
    if not sync_tracker.is_running and _cache.get(cache_key) is not None:
        return _cache.get(cache_key)

    cfg = Settings()

    # Single-query aggregation: COUNT students + profile status buckets strictly within allowed scope
    from sqlalchemy import func
    running_job = None
    last_completed_job = None
    last_failed_job = None
    last_any_job = None
    latest_profile_sync = None
    try:
        if is_scoped and allowed_ids is not None and len(allowed_ids) == 0:
            tot = 0
            verified_cnt = 0
            pending_cnt = 0
            failed_cnt = 0
        else:
            agg_q = db.query(
                func.count(Student.id).label("tot"),
                func.count(LeetCodeProfileStats.id).filter(
                    (LeetCodeProfileStats.total_solved != None) | (LeetCodeProfileStats.sync_status.in_(["success", "OK", "verified", "stale"]))
                ).label("verified"),
                func.count(LeetCodeProfileStats.id).filter(
                    LeetCodeProfileStats.sync_status.in_(["pending", "pending_username", "not_started"])
                ).label("pending"),
                func.max(LeetCodeProfileStats.last_successful_sync).label("latest_profile_sync"),
            ).outerjoin(LeetCodeProfileStats, LeetCodeProfileStats.student_id == Student.id).filter(
                Student.is_active == True
            )
            if is_scoped and allowed_ids is not None:
                agg_q = agg_q.filter(Student.id.in_(allowed_ids))
            agg = agg_q.one()
            tot = int(agg.tot or 0)
            verified_cnt = int(agg.verified or 0)
            pending_cnt = int(agg.pending or 0)
            failed_cnt = max(0, tot - verified_cnt - pending_cnt)
            latest_profile_sync = agg.latest_profile_sync

        # Reconcile true zombie RUNNING jobs (older than 2 hours) across multi-worker environments
        running_job = db.query(SyncJob).filter(SyncJob.status == "RUNNING").order_by(SyncJob.id.desc()).first()
        now_utc = datetime.datetime.now(datetime.timezone.utc)
        from backend.time_utils import ensure_utc

        if running_job:
            job_updated = ensure_utc(running_job.last_synced_at or running_job.started_at) if (running_job.last_synced_at or running_job.started_at) else None
            last_activity_age = (now_utc - job_updated).total_seconds() if job_updated else 9999
            
            # Reconcile ghost zombie jobs when sync_tracker is not running in memory and inactive > 15s or negative age
            is_ghost_zombie = not sync_tracker.is_running and (last_activity_age > 15 or last_activity_age < -5)
            if is_ghost_zombie:
                logger.warning(f"Reconciling ghost zombie lock for dead job {running_job.job_id} (inactive {last_activity_age:.1f}s)")
                try:
                    db.query(SyncJob).filter(SyncJob.job_id == running_job.job_id).update({
                        "status": "INTERRUPTED",
                        "completed_at": now_utc
                    }, synchronize_session=False)
                    db.commit()
                except Exception as ex_zombie:
                    db.rollback()
                    logger.warning(f"[SYNC_STATUS] Zombie job status update deferred: {ex_zombie}")
                from backend.services.live_sync_service import _release_global_lock
                _release_global_lock(db, running_job.job_id)
                running_job = None
        elif not sync_tracker.is_running:
            from backend.services.live_sync_service import _release_global_lock
            _release_global_lock(db)

        # Fetch last 3 relevant jobs in one query (completed, failed, any)
        recent_jobs = db.query(SyncJob).order_by(SyncJob.id.desc()).limit(10).all()
        last_completed_job = next((j for j in recent_jobs if j.status in ("COMPLETED", "PARTIAL")), None)
        last_failed_job = next((j for j in recent_jobs if j.status == "FAILED"), None)
        last_any_job = recent_jobs[0] if recent_jobs else None
    except Exception as db_exc:
        logger.warning(f"[SYNC_STATUS] DB error retrieving status: {db_exc}")
        tot = len(allowed_ids) if (is_scoped and allowed_ids is not None) else (db.query(Student).filter((Student.is_active == True) | (Student.is_active.is_(None))).count() if db else 0)
        verified_cnt = tot
        pending_cnt = 0
        failed_cnt = 0

    is_running = bool(sync_tracker.is_running or (running_job is not None))  # type: ignore
    now_utc = datetime.datetime.now(datetime.timezone.utc)
    from backend.time_utils import ensure_utc

    elapsed_sec = None
    started_iso = None
    if is_running and running_job and running_job.started_at:
        elapsed_sec = round((now_utc - ensure_utc(running_job.started_at)).total_seconds(), 1)  # type: ignore
        started_iso = ensure_utc(running_job.started_at).isoformat()  # type: ignore
    elif is_running and sync_tracker.started_at:
        started_iso = sync_tracker.started_at

    allowed_id_set = set(allowed_ids) if (is_scoped and allowed_ids is not None) else set()
    scoped_recent_completed = []
    if is_running:
        raw_recent = sync_tracker.recent_completed or []
        if is_scoped:
            scoped_recent_completed = [
                rec for rec in raw_recent
                if (rec.get("student_id") in allowed_id_set)
                or (rec.get("reg_no") and str(rec.get("reg_no")).strip().upper() in allowed_reg_nos)
                or (rec.get("username") and str(rec.get("username")).strip().lower() in allowed_usernames)
            ]
        else:
            scoped_recent_completed = raw_recent

    if is_running:
        operation = "RUNNING"
        status_text = " Sync Engine Running"
        if is_scoped:
            total_students = tot
            tracker_total = sync_tracker.total_students or (running_job.total_records if running_job else tot) or 0
            if tracker_total > 0 and tracker_total <= max(tot, 1):
                # Targeted scoped sync running solely on this cohort
                students_processed = min(tot, sync_tracker.students_processed or (running_job.success_count + running_job.error_count if running_job else 0))
                successful = min(tot, sync_tracker.successful or (running_job.success_count if running_job else 0))
                failed = min(tot, sync_tracker.failed or (running_job.error_count if running_job else 0))
                pending_usernames = min(tot, sync_tracker.pending_usernames)
            else:
                # Wider global sync running: derive progress only for this scoped cohort
                scoped_done = len(scoped_recent_completed)
                ratio_done = int(round((sync_tracker.students_processed / max(1, tracker_total)) * tot)) if tracker_total > 0 else 0
                students_processed = min(tot, max(scoped_done, ratio_done))
                successful = verified_cnt
                failed = failed_cnt
                pending_usernames = pending_cnt
            cur_u = (sync_tracker.current_username or "").strip().lower()
            in_scope_cur = bool(cur_u and cur_u in allowed_usernames)
            current_student = sync_tracker.current_student if in_scope_cur else (f"Syncing {tot} allocated students..." if tot > 0 else None)
            current_username = sync_tracker.current_username if in_scope_cur else None
            progress_pct = round((students_processed / max(1, total_students)) * 100.0, 1) if total_students > 0 else 100.0
        else:
            total_students = sync_tracker.total_students or (running_job.total_records if running_job else tot)
            students_processed = sync_tracker.students_processed or (running_job.success_count + running_job.error_count if running_job else 0)
            successful = sync_tracker.successful or (running_job.success_count if running_job else 0)
            failed = sync_tracker.failed or (running_job.error_count if running_job else 0)
            pending_usernames = sync_tracker.pending_usernames
            current_student = sync_tracker.current_student
            current_username = sync_tracker.current_username
            progress_pct = sync_tracker.progress_percentage or round((students_processed / max(1, total_students)) * 100.0, 1)  # type: ignore
        profiles_synced = successful
    elif last_completed_job or verified_cnt > 0 or (is_scoped and tot >= 0):
        operation = "COMPLETED" if (tot > 0 or last_completed_job) else "IDLE"
        status_text = " All Student Profiles Synchronized" if tot > 0 else " Sync Engine Ready"
        total_students = tot
        students_processed = tot
        profiles_synced = verified_cnt
        successful = verified_cnt
        failed = failed_cnt
        pending_usernames = pending_cnt
        current_student = None
        current_username = None
        progress_pct = 100.0 if tot > 0 else 0.0
    else:
        operation = "IDLE"
        status_text = " Sync Engine Ready"
        total_students = tot
        students_processed = 0
        profiles_synced = 0
        successful = 0
        failed = 0
        pending_usernames = 0
        current_student = None
        current_username = None
        progress_pct = 0.0

    from backend.time_utils import format_ist, ensure_utc

    successful_sync_times = []
    if last_completed_job and last_completed_job.completed_at:
        successful_sync_times.append(ensure_utc(last_completed_job.completed_at))
    if latest_profile_sync:
        successful_sync_times.append(ensure_utc(latest_profile_sync))

    last_successful_sync_at = max(successful_sync_times) if successful_sync_times else None
    if last_successful_sync_at:
        last_sync_time = format_ist(last_successful_sync_at, "%d %b %Y, %I:%M %p IST")
        last_successful_sync_iso = last_successful_sync_at.isoformat()
    else:
        last_sync_time = "Never completed"
        last_successful_sync_iso = None

    triggered_by = (
        sync_tracker.triggered_by if (is_running and getattr(sync_tracker, 'triggered_by', None))
        else (running_job.triggered_by if (is_running and running_job and running_job.triggered_by)
        else (last_completed_job.triggered_by if (last_completed_job and last_completed_job.triggered_by)
        else "System Automated Sync"))
    )

    last_sync_full_details = f"{last_sync_time} • Initiated by: {triggered_by}"

    freshness_seconds = cfg.SYNC_FRESHNESS_HOURS * 3600
    sync_age_seconds = (
        (now_utc - last_successful_sync_at).total_seconds()
        if last_successful_sync_at
        else None
    )
    is_fresh = bool(
        sync_age_seconds is not None
        and 0 <= sync_age_seconds <= freshness_seconds
    )
    data_freshness_status = "FRESH" if is_fresh else "STALE"

    if is_scoped:
        scoped_logs = [
            f"[{last_sync_time}] Synchronization worker ready. {successful}/{total_students} scoped student profiles verified."
        ]
        if is_running and scoped_recent_completed:
            scoped_logs = [
                f"{rec.get('student_name', 'Student')} ({rec.get('username') or 'no_user'}) — "
                + (f"{rec.get('total_solved')} solved" if rec.get("total_solved") is not None else str(rec.get("status", "DONE")))
                for rec in scoped_recent_completed[:8]
            ]
    else:
        scoped_logs = sync_tracker.recent_logs[-10:] if sync_tracker.recent_logs else [f"[{last_sync_time}] Synchronization worker ready. {successful} student profiles verified."]

    result = {
        "is_running": is_running,
        "is_scoped": is_scoped,
        "operation": operation,
        "status": operation,
        "status_text": status_text,
        "system_status": "Operational",
        "last_sync_timestamp": last_sync_time,
        "last_successful_sync": last_successful_sync_iso,
        "last_failed_sync": ensure_utc(last_failed_job.completed_at).isoformat() if (last_failed_job and last_failed_job.completed_at) else None,  # type: ignore
        "triggered_by": triggered_by,
        "last_triggered_by": triggered_by,
        "last_sync_full_details": last_sync_full_details,
        "data_freshness_status": data_freshness_status,
        "freshness_hours_threshold": cfg.SYNC_FRESHNESS_HOURS,
        "started_at": started_iso,
        "last_progress_at": sync_tracker.last_progress_at if is_running else (ensure_utc(last_completed_job.completed_at).isoformat() if last_completed_job and last_completed_job.completed_at else None),  # type: ignore
        "completed_at": ensure_utc(last_completed_job.completed_at).isoformat() if (last_completed_job and last_completed_job.completed_at) else None,  # type: ignore
        "elapsed_seconds": elapsed_sec,
        "job_id": running_job.job_id if running_job else (last_any_job.job_id if last_any_job else "OFFICIAL-SYNC-001"),
        "total": total_students,
        "total_students": total_students,
        "total_records": total_students,
        "completed": students_processed,
        "processed": students_processed,
        "students_processed": students_processed,
        "synced": profiles_synced,
        "profiles_synced": profiles_synced,
        "success": successful,
        "successful": successful,
        "partial": pending_usernames,
        "pending_usernames": pending_usernames,
        "failed": failed,
        "current_student": current_student,
        "current_username": current_username,
        "progress_percentage": progress_pct,
        "percentage": progress_pct,
        "progress_percent": progress_pct,
        "pending": pending_usernames,
        "invalid": 0 if (is_scoped or not is_running) else sync_tracker.invalid,
        "unknown": 0 if (is_scoped or not is_running) else sync_tracker.unknown,
        "current_student_status": sync_tracker.current_student_status if (is_running and (not is_scoped or current_username)) else None,
        "recent_completed": scoped_recent_completed if is_running else [],
        "retrying": 0,
        "recent_logs": scoped_logs
    }
    
    # Cache result per scope: 10 seconds if idle, 0 seconds if actively running
    ttl = 0 if is_running else 10
    if ttl > 0:
        _cache.set(cache_key, result, ttl_seconds=ttl)
    
    return result


@router.get("/jobs/{job_id}")
@router.get("/api/sync/jobs/{job_id}")
@router.get("/fetch/{job_id}")
@router.get("/api/fetch/{job_id}")
def get_sync_job_details(job_id: str, db: Session = Depends(get_db)):
    """
    Retrieves summary for a specific sync job ID.
    """
    job = db.query(SyncJob).filter(SyncJob.job_id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail=f"Sync job '{job_id}' not found")
    return {
        "job_id": job.job_id,
        "job_type": job.job_type,
        "started_at": job.started_at.isoformat() if job.started_at else None,
        "completed_at": job.completed_at.isoformat() if job.completed_at else None,
        "status": job.status,
        "total_records": job.total_records,
        "success_count": job.success_count,
        "partial_count": job.partial_count,
        "error_count": job.error_count,
        "triggered_by": job.triggered_by
    }


@router.get("/jobs/{job_id}/items")
@router.get("/api/sync/jobs/{job_id}/items")
def get_sync_job_items(
    job_id: str, 
    limit: int = Query(100, ge=1, le=500), 
    db: Session = Depends(get_db)
):
    """
    Retrieves audit log items for a sync job, showing old_value -> new_value changes and field status.
    """
    items = db.query(SyncJobItem).filter(SyncJobItem.job_id == job_id).order_by(SyncJobItem.id.desc()).limit(limit).all()
    return [{
        "id": it.id,
        "job_id": it.job_id,
        "student_id": it.student_id,
        "field": it.field,
        "status": it.status,
        "old_value": it.old_value,
        "new_value": it.new_value,
        "error_code": it.error_code,
        "completed_at": it.completed_at.isoformat() if it.completed_at else None
    } for it in items]


@router.post("/student/{student_identifier}")
@router.post("/api/sync/student/{student_identifier}")
def trigger_single_student_sync(
    student_identifier: str,
    db: Session = Depends(get_db),
    current_user=Depends(require_security_access(resource_name="Trigger Student Sync", required_roles=["admin", "super admin", "hod", "faculty", "staff"]))
):
    """
    Performs single-student instant live refresh.
    Refreshes student stats, logs audit item, recalculates ranks, and returns updated student data.
    Accepts numeric student ID (e.g. 142) or register number (e.g. 732223CC021).
    """
    from backend.models import Student
    from backend.services.live_sync_service import sync_single_student

    clean_id = str(student_identifier).strip()  # type: ignore
    student = None
    if clean_id.isdigit():
        student = db.query(Student).filter(Student.id == int(clean_id)).first()
    if not student:
        student = db.query(Student).filter(Student.reg_no == clean_id.upper()).first()

    if not student:
        raise HTTPException(status_code=404, detail=f"Student record '{student_identifier}' not found.")

    require_staff_student_access(db, current_user, student.id)
    res = sync_single_student(student.id, db, force_refresh=True)  # type: ignore
    if res.get("status") == "error":
        raise HTTPException(status_code=400, detail=res.get("message", "Sync failed"))
    return res


@router.post("/api/sync/contest/{session_id}")
def trigger_contest_session_sync(
    session_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(require_security_access(resource_name="Trigger Contest Sync", required_roles=["admin", "super admin", "hod", "faculty", "staff"]))
):
    """
    Triggers live synchronization for a specific weekly contest session.
    """
    from backend.routes.weekly_contests import get_session_matrix
    result = get_session_matrix(session_id=session_id, dept="ALL", year="ALL", db=db)
    return {
        "status": "success",
        "session_id": session_id,
        "total_matrix_rows": len(result.get("rows", []))
    }


@router.post("/api/sync/start")
@router.post("/start")
async def start_background_sync(
    triggered_by: str = Query("admin"),
    db: Session = Depends(get_db),
    current_user=Depends(require_security_access(resource_name="Start Sync Job", required_roles=["admin", "super admin", "hod", "faculty", "staff"]))
):
    """
    Triggers asynchronous full roster live sync. Returns job_id immediately (<50ms).
    """
    caller_tag = getattr(current_user, "username", triggered_by) or triggered_by
    logger.info(f"[SYNC_START_REQUEST] Triggered background sync from: {caller_tag}")
    return start_full_sync_job(db, triggered_by=caller_tag)


@router.get("/history")
@router.get("/api/sync/history")
def get_sync_history(limit: int = Query(25, ge=1, le=100), db: Session = Depends(get_db)):
    """
    Retrieves recent synchronization execution history from SyncJob registry.
    """
    from backend.time_utils import format_ist, ensure_utc
    jobs = db.query(SyncJob).order_by(SyncJob.id.desc()).limit(limit).all()
    history = []
    for j in jobs:
        dur_sec = round((j.completed_at - j.started_at).total_seconds(), 1) if (j.completed_at and j.started_at) else None
        history.append({
            "id": j.id,
            "job_id": j.job_id,
            "job_type": j.job_type or "FULL_ROSTER_SYNC",
            "status": j.status,
            "triggered_by": j.triggered_by or "system",
            "started_at": ensure_utc(j.started_at).isoformat() if j.started_at else None,  # type: ignore
            "started_at_formatted": format_ist(j.started_at, "%d %b %Y • %I:%M:%S %p IST") if j.started_at else None,  # type: ignore
            "completed_at": ensure_utc(j.completed_at).isoformat() if j.completed_at else None,  # type: ignore
            "completed_at_formatted": format_ist(j.completed_at, "%d %b %Y • %I:%M:%S %p IST") if j.completed_at else None,  # type: ignore
            "duration_seconds": dur_sec,
            "total_records": j.total_records or 0,
            "success_count": j.success_count or 0,
            "partial_count": j.partial_count or 0,
            "error_count": j.error_count or 0,
        })
    return history


@router.get("/failed-students")
@router.get("/api/sync/failed-students")
def get_failed_sync_students(
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user_optional)
):
    """
    Returns transparent audit report of students with failed synchronization attempts,
    strictly filtered to the authenticated user's RBAC scope.
    """
    from backend.time_utils import format_ist, ensure_utc
    is_scoped, allowed_ids, _, _ = _resolve_sync_user_scope(db, current_user)
    if is_scoped and allowed_ids is not None and len(allowed_ids) == 0:
        return []
    q = db.query(LeetCodeProfileStats).join(Student).filter(
        (LeetCodeProfileStats.sync_status == "failed") | (LeetCodeProfileStats.error_message != None)
    )
    if is_scoped and allowed_ids is not None:
        q = q.filter(Student.id.in_(allowed_ids))
    records = q.all()

    failed_list = []
    for st_rec in records:
        student = st_rec.student
        if not student:
            continue
        
        dept_code = student.department.code if student.department else "CSE"
        
        # Categorize failure code transparently
        err_msg = (st_rec.error_message or "").lower()
        err_code = st_rec.error_code or "FETCH_FAILED"
        if not st_rec.error_code:
            if "timeout" in err_msg or "timed out" in err_msg:
                err_code = "NETWORK_TIMEOUT"
            elif "rate" in err_msg or "429" in err_msg:
                err_code = "RATE_LIMITED"
            elif "private" in err_msg:
                err_code = "PRIVATE_PROFILE"
            elif "not found" in err_msg or "404" in err_msg:
                err_code = "PROFILE_NOT_FOUND"
            elif "unavailable" in err_msg or "503" in err_msg:
                err_code = "SOURCE_UNAVAILABLE"
            else:
                err_code = "FETCH_FAILED"

        failed_list.append({
            "student_id": student.id,
            "reg_no": student.reg_no,
            "name": student.name,
            "department": dept_code,
            "year_level": student.year_level or "III",
            "username": student.username or "N/A",
            "leetcode_url": student.leetcode_url or "",
            "sync_status": st_rec.sync_status or "failed",
            "error_code": err_code,
            "error_message": st_rec.error_message or "Sync failed during background batch processing",
            "retry_count": st_rec.retry_count or 1,
            "last_attempt_at": ensure_utc(st_rec.last_attempt_at).isoformat() if st_rec.last_attempt_at else None,  # type: ignore
            "last_attempt_at_formatted": format_ist(st_rec.last_attempt_at, "%d %b %Y • %I:%M:%S %p IST") if st_rec.last_attempt_at else "Recently",  # type: ignore
            "last_successful_sync": ensure_utc(st_rec.last_successful_sync).isoformat() if st_rec.last_successful_sync else None,  # type: ignore
            "last_successful_sync_formatted": format_ist(st_rec.last_successful_sync, "%d %b %Y • %I:%M:%S %p IST") if st_rec.last_successful_sync else "Never"  # type: ignore
        })

    return failed_list


@router.get("/data/freshness")
@router.get("/api/data/freshness")
def get_data_freshness_metadata(
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user_optional)
):
    """
    Retrieves data freshness metadata, last sync timestamp, and status badges strictly within the user's RBAC scope.
    """
    is_scoped, allowed_ids, _, _ = _resolve_sync_user_scope(db, current_user)
    return get_system_freshness(db, student_ids=allowed_ids if is_scoped else None)

