import datetime
from fastapi import APIRouter, Depends, BackgroundTasks
from sqlalchemy.orm import Session

from backend.database import get_db
from backend.models import WeeklySessionSnapshot, Student, LeetCodeProfileStats, Department, Section
from backend.schemas import WeeklySessionOut, DashboardSummary
from backend.session_tracker import get_or_create_current_session
from backend.cache import cache

router = APIRouter(prefix="/api/sessions", tags=["Sessions"])

@router.get("/current", response_model=WeeklySessionOut)
def get_current_session_info(db: Session = Depends(get_db)):
    return get_or_create_current_session(db)

from backend.security import get_current_user_optional
from backend.services.authorization_service import apply_role_based_student_filter

@router.get("/dashboard-summary", response_model=DashboardSummary)
def get_dashboard_summary(db: Session = Depends(get_db), current_user = Depends(get_current_user_optional)):
    import time
    from sqlalchemy.exc import OperationalError
    import logging

    max_retries = 3
    for attempt in range(max_retries):
        try:
            return _get_dashboard_summary_impl(db, current_user)
        except OperationalError as e:
            if attempt < max_retries - 1:
                logging.warning(f"[DB_RETRY] Transient DB error in dashboard-summary (attempt {attempt+1}/{max_retries}): {e}")
                db.rollback()
                time.sleep(0.5 * (attempt + 1))
                continue
            raise

def _get_dashboard_summary_impl(db: Session, current_user):
    from sqlalchemy import func, case, and_, or_
    from backend.constants import is_production_department, get_test_student_exclusion_clauses
    from backend.services.authorization_service import is_user_global_admin, resolve_user_report_department_scope

    bind_id = id(db.get_bind()) if hasattr(db, "get_bind") else 0
    if not current_user or is_user_global_admin(current_user):
        cache_key = f"dashboard_summary_v3:{bind_id}:global"
    else:
        role_clean = (getattr(current_user, "override_role", None) or getattr(current_user, "role", None) or "public").strip().lower()
        cache_key = f"dashboard_summary_v3:{bind_id}:{current_user.id}:{role_clean}"
    cached = cache.get(cache_key)
    if cached:
        return cached

    # 1. Base query with Role-Based Scoping (excluding non-production & test fixture records)
    prod_depts = [
        d for d in db.query(Department).all()
        if is_production_department(str(d.code or ""), str(d.name or ""))
    ]
    prod_dept_ids = [d.id for d in prod_depts]

    base_student_query = db.query(Student.id).filter(
        Student.is_active == True,
        *get_test_student_exclusion_clauses(Student)
    )
    if prod_dept_ids:
        base_student_query = base_student_query.filter(Student.department_id.in_(prod_dept_ids))

    if current_user:
        base_student_query = apply_role_based_student_filter(base_student_query, current_user, db)

    scoped_dept_rows = (
        db.query(Student.department_id)
        .filter(Student.id.in_(base_student_query), Student.department_id.isnot(None))
        .distinct()
        .all()
    )
    scoped_dept_ids = [int(r[0]) for r in scoped_dept_rows if r[0] is not None]

    if current_user and not is_user_global_admin(current_user):
        auth_dept_ids, _ = resolve_user_report_department_scope(db, current_user)
        if scoped_dept_ids:
            total_departments = len(scoped_dept_ids)
            total_sections = db.query(func.count(Section.id)).filter(Section.department_id.in_(scoped_dept_ids)).scalar() or 0
        else:
            total_departments = len(auth_dept_ids)
            total_sections = db.query(func.count(Section.id)).filter(Section.department_id.in_(auth_dept_ids)).scalar() or 0 if auth_dept_ids else 0
    else:
        total_departments = len(scoped_dept_ids)
        total_sections = db.query(func.count(Section.id)).filter(Section.department_id.in_(scoped_dept_ids)).scalar() or 0 if scoped_dept_ids else 0

    current_session = get_or_create_current_session(db)

    # 2 & 3. Consolidated single-pass sync-state & performance aggregation
    has_username_expr = and_(Student.username.isnot(None), Student.username != "")
    no_username_expr = or_(Student.username.is_(None), Student.username == "")
    verified_expr = and_(
        has_username_expr,
        or_(
            LeetCodeProfileStats.sync_status.in_(['success', 'OK', 'verified', 'not_started']),
            LeetCodeProfileStats.status.in_(['verified', 'OK', 'pending']),
            LeetCodeProfileStats.total_solved > 0,
            LeetCodeProfileStats.total_solved.isnot(None),
        ),
    )
    failed_expr = and_(
        has_username_expr,
        LeetCodeProfileStats.sync_status.in_(['failed', 'mismatch', 'TIMEOUT', 'IDENTITY_MISMATCH', 'INVALID_USERNAME']),
    )

    agg_result = (
        db.query(
            func.count(Student.id).label("total_students"),
            func.sum(case((verified_expr, 1), else_=0)).label("verified"),
            func.sum(case((no_username_expr, 1), else_=0)).label("no_username"),
            func.sum(case((failed_expr, 1), else_=0)).label("failed"),
            func.sum(LeetCodeProfileStats.total_solved).label("total_problems"),
            func.max(LeetCodeProfileStats.contest_rating).label("highest_rating"),
            func.sum(case((LeetCodeProfileStats.total_solved > 0, 1), else_=0)).label("active_students"),
        )
        .select_from(Student)
        .outerjoin(LeetCodeProfileStats, Student.id == LeetCodeProfileStats.student_id)
        .filter(Student.id.in_(base_student_query))
        .first()
    )

    total_students = int(agg_result.total_students or 0) if agg_result else 0
    verified = int(agg_result.verified or 0) if agg_result else 0
    no_username = int(agg_result.no_username or 0) if agg_result else 0
    failed = int(agg_result.failed or 0) if agg_result else 0
    pending = max(0, total_students - (verified + no_username + failed))

    total_problems = int(agg_result.total_problems) if agg_result and agg_result.total_problems else 0
    highest_rating = float(agg_result.highest_rating) if agg_result and agg_result.highest_rating else 0.0
    active_students = int(agg_result.active_students or 0) if agg_result else 0

    # 4. Top ranker
    top_college_ranker = None
    top_student = db.query(Student.name).join(LeetCodeProfileStats).filter(Student.id.in_(base_student_query)).order_by(LeetCodeProfileStats.total_solved.desc().nullslast()).first()
    if top_student:
        top_college_ranker = top_student[0]

    avg_solved = round(total_problems / max(total_students, 1), 1)
    
    avg_progress = 0.0
    if current_session:
        snaps_agg = db.query(
            func.sum(WeeklySessionSnapshot.problems_added),
            func.count(WeeklySessionSnapshot.id)
        ).filter(
            WeeklySessionSnapshot.session_id == current_session.id,
            WeeklySessionSnapshot.student_id.in_(base_student_query),
        ).first()
        
        if snaps_agg and snaps_agg[1] and snaps_agg[1] > 0:
            avg_progress = round((snaps_agg[0] or 0) / snaps_agg[1], 1)
        else:
            avg_progress = round(total_problems / max(total_students, 1), 1)

    from backend.services.contest_discovery import get_current_ist_datetime
    now_ist = get_current_ist_datetime()
    is_sunday = (now_ist.weekday() == 6)
    
    start_dt = now_ist.replace(hour=8, minute=0, second=0, microsecond=0)
    end_dt = now_ist.replace(hour=9, minute=30, second=0, microsecond=0)

    if is_sunday and start_dt <= now_ist <= end_dt:
        is_session_live = True
        countdown_sec = int((end_dt - now_ist).total_seconds())
        session_phase = "LIVE_NOW"
    elif is_sunday and now_ist < start_dt:
        is_session_live = False
        countdown_sec = int((start_dt - now_ist).total_seconds())
        session_phase = "SCHEDULED_TODAY"
    else:
        is_session_live = False
        days_until_sunday = (6 - now_ist.weekday()) % 7
        if days_until_sunday == 0:
            days_until_sunday = 7
        next_sunday = (now_ist + datetime.timedelta(days=days_until_sunday)).replace(hour=8, minute=0, second=0, microsecond=0)
        countdown_sec = int((next_sunday - now_ist).total_seconds())
        session_phase = "SCHEDULED_NEXT_WEEK"

    # 5. Check if Sync Engine is running via SyncJob table
    from backend.models import SyncJob
    running_job = db.query(SyncJob).filter(SyncJob.status == "RUNNING").first()
    is_running = running_job is not None
    processed = running_job.processed_count if running_job else 0
    total = running_job.total_records if running_job else total_students
    percentage = round((processed / max(total, 1)) * 100, 2) if is_running else 0.0  # type: ignore

    current_session_payload = None
    if current_session:
        current_session_payload = WeeklySessionOut.model_validate(current_session).model_dump()
        if current_user and not is_user_global_admin(current_user):
            from backend.models import WeeklyPublicResult
            scoped_res = db.query(WeeklyPublicResult).filter(
                WeeklyPublicResult.session_id == current_session.id,
                WeeklyPublicResult.student_id.in_(base_student_query),
            ).all()
            off_cnt = sum(1 for r in scoped_res if (r.participation_status or "").upper() in ("OFFICIAL_ATTENDED", "PUBLIC_ATTENDED", "PUBLIC", "ATTENDED", "LIVE"))
            virt_cnt = sum(1 for r in scoped_res if (r.participation_status or "").upper() in ("VIRTUAL", "VIRTUAL_ATTENDED"))
            current_session_payload["total_students"] = total_students
            current_session_payload["official_participants"] = off_cnt
            current_session_payload["virtual_participants"] = virt_cnt
            current_session_payload["not_participated"] = max(0, total_students - off_cnt - virt_cnt)

    resp = {
        "scope": {
            "total_students": total_students,
            "total_departments": total_departments,
            "total_sections": total_sections
        },
        "sync": {
            "is_running": is_running,
            "processed": processed,
            "total": total,
            "percentage": percentage
        },
        "verification": {
            "verified": verified,
            "pending": pending,
            "failed": failed,
            "no_username": no_username
        },
        "performance": {
            "total_problems_solved": total_problems,
            "active_students": active_students,
            "average_problems_solved": avg_solved,
            "average_weekly_progress": avg_progress,
            "highest_contest_rating": highest_rating,
            "top_college_ranker": top_college_ranker
        },
        "session": {
            "current_session": current_session_payload,
            "is_session_live": is_session_live,
            "session_phase": session_phase,
            "next_session_countdown_seconds": max(countdown_sec, 0)
        }
    }
    cache.set(cache_key, resp, ttl_seconds=60, tags=["sessions", "students", "dashboard"])
    return resp

async def _bg_run_start_snapshot(session_id: int) -> None:
    from backend.database import SessionLocal
    from backend.services.weekly_session_manager import trigger_start_snapshot_0800
    with SessionLocal() as bg_db:
        await trigger_start_snapshot_0800(bg_db, session_id)

async def _bg_run_final_snapshot(session_id: int) -> None:
    from backend.database import SessionLocal
    from backend.services.weekly_session_manager import trigger_final_snapshot_0930
    with SessionLocal() as bg_db:
        await trigger_final_snapshot_0930(bg_db, session_id)

@router.post("/trigger-start")
def trigger_session_start(background_tasks: BackgroundTasks, db: Session = Depends(get_db)):
    session = get_or_create_current_session(db)
    session_id = int(cast(Any, session).id)
    background_tasks.add_task(_bg_run_start_snapshot, session_id)
    return {"message": "Session start (8:00 AM baseline snapshot) triggered in background.", "session_id": session_id}

@router.post("/trigger-end")
def trigger_session_end(background_tasks: BackgroundTasks, db: Session = Depends(get_db)):
    session = get_or_create_current_session(db)
    session_id = int(cast(Any, session).id)
    background_tasks.add_task(_bg_run_final_snapshot, session_id)
    return {"message": "Session end (9:30 AM snapshot & progress evaluation) triggered in background.", "session_id": session_id}
