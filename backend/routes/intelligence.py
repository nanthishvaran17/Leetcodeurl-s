"""
Unified API Router for AI-Powered Institutional LeetCode Coding Intelligence Platform
Exposes endpoints for Risk Prediction, Explainable AI, Faculty Action Queue, Interventions,
Student Coding Profile, DSA Map, Learning Paths, HOD Command Center, What-If Simulator,
Natural Language AI Query, and Alert Center.
"""

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from typing import Any, List, Optional, Union
from pydantic import BaseModel
import datetime

from backend.database import get_db
from backend.models import Student, User, SystemAlert
from backend.security import require_role
from backend.services.student_risk_engine import calculate_student_risk_engine
from backend.services.learning_path_generator import generate_personalized_learning_path
from backend.services.contest_readiness_engine import get_digital_coding_profile
from backend.services.hod_analytics_engine import (
    calculate_department_health_score, get_institutional_benchmarks,
    get_hod_what_is_happening_summary, simulate_what_if_scenario
)
from backend.services.ai_query_engine import answer_ai_department_query

router = APIRouter(prefix="/api/intelligence", tags=["AI Coding Intelligence Platform"])

# Request Schemas
class CreateInterventionRequest(BaseModel):
    student_id: int
    faculty_id: Optional[int] = None
    title: str
    reason: str
    assigned_topics: List[str]
    priority: str = "High"

class UpdateInterventionRequest(BaseModel):
    status: str # Pending, In Progress, Completed, Monitoring, Resolved
    improvement_notes: Optional[str] = None

class WhatIfRequest(BaseModel):
    current_participation_pct: float = 72.0
    target_participation_pct: float = 87.0
    current_at_risk_count: int = 12

class AIQueryRequest(BaseModel):
    query: str


# ============================================================================
# 1. STUDENT CODING PROFILE & RISK ENGINE
# ============================================================================

@router.get("/student/{student_id}/digital-profile")
def get_student_digital_profile_endpoint(student_id: int, db: Session = Depends(get_db)):
    """
    Returns full Digital Coding Profile, 16 DSA topic skill map, Contest Readiness,
    Consistency metrics, and Risk score for a student.
    """
    student = db.query(Student).filter(Student.id == student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found")

    profile = get_digital_coding_profile(db, student)
    risk = calculate_student_risk_engine(db, student)
    learning_path = generate_personalized_learning_path(db, student)

    profile["risk_engine"] = risk
    profile["learning_path"] = learning_path
    return profile

@router.get("/student/{student_id}/risk")
def get_student_risk_endpoint(student_id: int, db: Session = Depends(get_db)):
    """
    Returns Explainable AI Risk Score (0-100), Level, Evidence, Explanation & Recommended Action.
    """
    student = db.query(Student).filter(Student.id == student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found")

    return calculate_student_risk_engine(db, student)

@router.get("/student/{student_id}/learning-path")
def get_student_learning_path_endpoint(student_id: int, db: Session = Depends(get_db)):
    """
    Returns personalized 4-week adaptive learning plan.
    """
    student = db.query(Student).filter(Student.id == student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found")

    return generate_personalized_learning_path(db, student)


# ============================================================================
# 2. FACULTY ACTION CENTER, INTERVENTIONS & MENTORING LIFECYCLE
# ============================================================================

def _resolve_faculty_action_scope(
    db: Session,
    current_user: User,
    clean_dept_id: Optional[int],
) -> tuple[Optional[int], Optional[Union[int, List[int]]], bool]:
    """Resolve (faculty_id_val, eff_dept_id, hod_unscoped_empty) for Faculty Action Center endpoints."""
    from backend.services.authorization_service import (
        _STAFF_ROLES,
        _HOD_ROLES,
        _normalize_role,
        get_hod_authorized_department_ids,
    )

    role_clean = _normalize_role(current_user)
    raw_fac_id = getattr(current_user, "id", None)
    faculty_id_val: Optional[int] = int(raw_fac_id) if (role_clean in _STAFF_ROLES and raw_fac_id is not None) else None
    eff_dept_id: Optional[Union[int, List[int]]] = clean_dept_id

    if role_clean in _HOD_ROLES:
        authorized_ids = get_hod_authorized_department_ids(db, current_user)
        if not authorized_ids:
            return faculty_id_val, None, True
        if clean_dept_id and clean_dept_id in authorized_ids:
            eff_dept_id = clean_dept_id
        elif clean_dept_id:
            eff_dept_id = authorized_ids[0]
        else:
            eff_dept_id = authorized_ids if len(authorized_ids) > 1 else authorized_ids[0]

    return faculty_id_val, eff_dept_id, False


def _require_action_access(db: Session, action_id: int, current_user: User):
    """Fetch action item and enforce staff mentorship isolation."""
    from backend.models import FacultyActionQueueItem, FacultyStudentAssignment
    from backend.services.authorization_service import _STAFF_ROLES, _normalize_role

    item = db.query(FacultyActionQueueItem).filter(FacultyActionQueueItem.id == action_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Action not found")

    if _normalize_role(current_user) in _STAFF_ROLES:
        assignment = db.query(FacultyStudentAssignment).filter(
            FacultyStudentAssignment.faculty_id == current_user.id,
            FacultyStudentAssignment.student_id == item.student_id,
            FacultyStudentAssignment.is_active == True,
        ).first()
        if not assignment:
            raise HTTPException(
                status_code=403,
                detail="Access restricted: This student is not assigned to your mentorship.",
            )
    return item


def _clean_optional_date_str(val: Optional[Union[datetime.date, str]]) -> Optional[datetime.date]:
    if val is None:
        return None
    if isinstance(val, datetime.date):
        return val
    s = str(val).strip()
    if not s:
        return None
    try:
        return datetime.date.fromisoformat(s[:10])
    except ValueError:
        return None


class FacultyActionUpdateRequest(BaseModel):
    status: Optional[str] = None
    assigned_faculty_name: Optional[str] = None
    action_taken: Optional[str] = None
    faculty_notes: Optional[str] = None
    evidence_remarks: Optional[str] = None
    follow_up_date: Optional[Union[datetime.date, str]] = None
    next_review_date: Optional[Union[datetime.date, str]] = None
    user_name: Optional[str] = None
    updated_by_name: Optional[str] = None

class FacultyAssignRequest(BaseModel):
    assigned_faculty_name: Optional[str] = None
    faculty_name: Optional[str] = None
    user_name: Optional[str] = None
    updated_by_name: Optional[str] = None

class FacultyStatusRequest(BaseModel):
    status: str
    reason: Optional[str] = None
    user_name: Optional[str] = None
    updated_by_name: Optional[str] = None

class FacultyNoteRequest(BaseModel):
    note: str
    action_taken: Optional[str] = None
    user_name: Optional[str] = None
    updated_by_name: Optional[str] = None

class FacultyFollowUpRequest(BaseModel):
    follow_up_date: Union[datetime.date, str]
    next_review_date: Optional[Union[datetime.date, str]] = None
    note: Optional[str] = None
    user_name: Optional[str] = None
    updated_by_name: Optional[str] = None

class FacultyEscalateRequest(BaseModel):
    escalated_to: str = "HOD"
    reason: str = "Unresolved critical performance risk"
    user_name: Optional[str] = None
    updated_by_name: Optional[str] = None


@router.get("/faculty/actions/kpis")
def get_faculty_kpis_endpoint(
    dept_id: Optional[int] = Query(None),
    department_id: Optional[int] = Query(None),
    year_level: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    assigned_faculty: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role("faculty", "staff", "hod", "admin", "super_admin", "super admin"))
):
    """
    Returns real database KPI metrics scoped to the requesting user's role.
    Faculty/Staff: Only their assigned students.
    HOD/Admin: Full department or institution.
    """
    from backend.services.faculty_action_engine import get_faculty_kpis

    clean_dept_id = department_id if isinstance(department_id, int) else (dept_id if isinstance(dept_id, int) else None)
    clean_year = year_level if isinstance(year_level, str) else None
    clean_search = search if isinstance(search, str) else None
    clean_assigned = assigned_faculty if isinstance(assigned_faculty, str) else None

    faculty_id_val, eff_dept_id, is_empty_hod = _resolve_faculty_action_scope(db, current_user, clean_dept_id)
    if is_empty_hod:
        return {
            "Critical": 0, "High": 0, "Medium": 0, "Low": 0,
            "Pending": 0, "In Progress": 0, "Monitoring": 0, "Completed": 0, "Resolved": 0,
            "Overdue": 0, "Escalated": 0, "total": 0,
            "critical_count": 0, "high_count": 0, "medium_count": 0, "low_count": 0,
            "pending_count": 0, "in_progress_count": 0, "monitoring_count": 0, "completed_count": 0, "resolved_count": 0,
            "overdue_count": 0, "escalated_count": 0, "total_actions": 0, "distinct_students": 0,
            "immediate_attention_count": 0, "staff_options": [],
        }

    dept_id_val: Any = eff_dept_id
    return get_faculty_kpis(
        db,
        department_id=dept_id_val,
        faculty_id=faculty_id_val,
        year_level=clean_year,
        search=clean_search,
        assigned_faculty=clean_assigned,
    )


@router.get("/faculty/actions")
def get_faculty_actions_endpoint(
    priority: Optional[str] = Query(None),
    status: Optional[str] = Query(None),
    department_id: Optional[int] = Query(None),
    dept_id: Optional[int] = Query(None),
    year_level: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    assigned_faculty: Optional[str] = Query(None),
    is_overdue: Optional[bool] = Query(None),
    is_escalated: Optional[bool] = Query(None),
    open_only: Optional[bool] = Query(None),
    sort_by: Optional[str] = Query("priority_score"),
    sort_dir: Optional[str] = Query("desc"),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=200),
    limit: Optional[int] = Query(None),
    offset: Optional[int] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role("faculty", "staff", "hod", "admin", "super_admin", "super admin"))
):
    """
    Returns filtered and sorted Faculty Action Queue.
    Faculty/Staff see only their assigned students.
    HOD sees only their department's students.
    Admin sees all.
    """
    from backend.services.faculty_action_engine import get_faculty_actions_list, detect_and_sync_faculty_signals

    clean_priority = priority if isinstance(priority, str) else None
    clean_status = status if isinstance(status, str) else None
    clean_dept_id = department_id if isinstance(department_id, int) else (dept_id if isinstance(dept_id, int) else None)
    clean_year = year_level if isinstance(year_level, str) else None
    clean_search = search if isinstance(search, str) else None
    clean_assigned = assigned_faculty if isinstance(assigned_faculty, str) else None
    clean_overdue = is_overdue if isinstance(is_overdue, bool) else None
    clean_escalated = is_escalated if isinstance(is_escalated, bool) else None
    clean_open_only = open_only if isinstance(open_only, bool) else None
    clean_sort_by = sort_by if isinstance(sort_by, str) else "priority_score"
    clean_sort_dir = sort_dir if isinstance(sort_dir, str) else "desc"

    faculty_id_val, eff_dept_id, is_empty_hod = _resolve_faculty_action_scope(db, current_user, clean_dept_id)
    if is_empty_hod:
        return {"items": [], "total": 0, "total_count": 0, "filtered_count": 0, "page": page, "page_size": page_size, "kpi": {}}

    eff_limit = limit if (isinstance(limit, int) and limit > 0) else (page_size if isinstance(page_size, int) else 20)
    eff_offset = offset if isinstance(offset, int) else ((page - 1) * eff_limit if isinstance(page, int) else 0)

    dept_id_val: Any = eff_dept_id

    data = get_faculty_actions_list(
        db,
        priority=clean_priority,
        status=clean_status,
        department_id=dept_id_val,
        year_level=clean_year,
        search=clean_search,
        limit=eff_limit,
        offset=eff_offset,
        faculty_id=faculty_id_val,
        is_overdue=clean_overdue,
        is_escalated=clean_escalated,
        assigned_faculty=clean_assigned,
        sort_by=clean_sort_by,
        sort_dir=clean_sort_dir,
        open_only=clean_open_only,
    )
    if data["total"] == 0 and not clean_search and not clean_priority and not clean_status and not clean_assigned and not clean_overdue and not clean_escalated and not clean_open_only:
        detect_and_sync_faculty_signals(db, faculty_id=faculty_id_val)
        data = get_faculty_actions_list(
            db,
            priority=clean_priority,
            status=clean_status,
            department_id=dept_id_val,
            year_level=clean_year,
            search=clean_search,
            limit=eff_limit,
            offset=eff_offset,
            faculty_id=faculty_id_val,
            is_overdue=clean_overdue,
            is_escalated=clean_escalated,
            assigned_faculty=clean_assigned,
            sort_by=clean_sort_by,
            sort_dir=clean_sort_dir,
            open_only=clean_open_only,
        )
    data["page"] = page if isinstance(page, int) else 1
    data["page_size"] = eff_limit
    return data


@router.post("/faculty/actions/detect-signals")
def post_detect_faculty_signals_endpoint(
    force: bool = Query(False),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role("faculty", "staff", "hod", "admin", "super_admin", "super admin"))
):
    """
    Triggers on-demand automated signal sweep across active students in the user's scope.
    """
    from backend.services.faculty_action_engine import detect_and_sync_faculty_signals
    faculty_id_val, _, is_empty_hod = _resolve_faculty_action_scope(db, current_user, None)
    if is_empty_hod:
        return {"status": "success", "new_signals_created": 0, "existing_signals_updated": 0, "total_processed": 0, "message": "No authorized students in scope."}
    res = detect_and_sync_faculty_signals(db, force=force, faculty_id=faculty_id_val)
    return {
        "status": res.get("status", "success"),
        "new_signals_created": res.get("created", 0),
        "existing_signals_updated": res.get("updated", 0),
        "resolved_signals": res.get("resolved", 0),
        "total_processed": res.get("created", 0) + res.get("updated", 0) + res.get("resolved", 0),
        "message": f"{res.get('created', 0)} new signals created, {res.get('updated', 0)} updated."
    }


@router.put("/faculty/actions/{action_id}")
def put_faculty_action_endpoint(
    action_id: int,
    req: FacultyActionUpdateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role("faculty", "staff", "hod", "admin", "super_admin", "super admin"))
):
    """
    Updates action details (PUT), status, notes, follow-up date with audit trail.
    """
    from backend.services.faculty_action_engine import update_faculty_action_details
    _require_action_access(db, action_id, current_user)
    actor_name = req.user_name or req.updated_by_name or getattr(current_user, "full_name", None) or getattr(current_user, "username", None) or "Faculty Mentor"
    try:
        return update_faculty_action_details(
            db,
            item_id=action_id,
            status=req.status,
            assigned_faculty_name=req.assigned_faculty_name,
            action_taken=req.action_taken,
            faculty_notes=req.faculty_notes,
            evidence_remarks=req.evidence_remarks,
            follow_up_date=_clean_optional_date_str(req.follow_up_date),
            next_review_date=_clean_optional_date_str(req.next_review_date),
            user_name=actor_name
        )
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))


@router.get("/faculty/actions/{action_id}")
def get_single_faculty_action_endpoint(
    action_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role("faculty", "staff", "hod", "admin", "super_admin", "super admin"))
):
    """
    Returns single action details with timeline and student metrics.
    """
    from backend.models import LeetCodeProfileStats
    from backend.services.faculty_action_engine import get_action_timeline

    item = _require_action_access(db, action_id, current_user)
    st = item.student
    stats = db.query(LeetCodeProfileStats).filter(LeetCodeProfileStats.student_id == st.id).first() if st else None
    timeline = get_action_timeline(db, action_id)

    return {
        "id": item.id,
        "student_id": item.student_id,
        "reg_no": st.reg_no if st else "",
        "student_name": st.name if st else "",
        "department": st.department.name if (st and st.department) else "CSE",
        "year_level": st.year_level or "III",
        "leetcode_username": st.username or "",
        "priority": item.priority,
        "priority_score": item.priority_score,
        "signal_type": item.signal_type,
        "contest_id": item.contest_id,
        "reason": item.reason,
        "recommended_action": item.recommended_action,
        "status": item.status,
        "assigned_faculty_name": item.assigned_faculty_name,
        "due_date": item.due_date.strftime("%d %b %Y") if item.due_date else None,
        "follow_up_date": item.follow_up_date.strftime("%d %b %Y") if item.follow_up_date else None,
        "next_review_date": item.next_review_date.strftime("%d %b %Y") if item.next_review_date else None,
        "action_taken": item.action_taken,
        "faculty_notes": item.faculty_notes,
        "evidence_remarks": item.evidence_remarks,
        "is_escalated": item.is_escalated,
        "escalated_to": item.escalated_to,
        "stats": {
            "total_solved": stats.total_solved if stats else 0,
            "contest_rating": stats.contest_rating if stats else 0.0,
            "easy_solved": stats.easy_solved if stats else 0,
            "medium_solved": stats.medium_solved if stats else 0,
            "hard_solved": stats.hard_solved if stats else 0,
        },
        "timeline": timeline
    }


@router.patch("/faculty/actions/{action_id}")
def patch_faculty_action_endpoint(
    action_id: int,
    req: FacultyActionUpdateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role("faculty", "staff", "hod", "admin", "super_admin", "super admin"))
):
    """
    Updates action details, status, notes, follow-up date with audit trail.
    """
    from backend.services.faculty_action_engine import update_faculty_action_details
    _require_action_access(db, action_id, current_user)
    actor_name = req.user_name or req.updated_by_name or getattr(current_user, "full_name", None) or getattr(current_user, "username", None) or "Faculty Mentor"
    try:
        res = update_faculty_action_details(
            db,
            item_id=action_id,
            status=req.status,
            assigned_faculty_name=req.assigned_faculty_name,
            action_taken=req.action_taken,
            faculty_notes=req.faculty_notes,
            evidence_remarks=req.evidence_remarks,
            follow_up_date=_clean_optional_date_str(req.follow_up_date),
            next_review_date=_clean_optional_date_str(req.next_review_date),
            user_name=actor_name
        )
        return res
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))


@router.post("/faculty/actions/{action_id}/assign")
def post_assign_faculty_endpoint(
    action_id: int,
    req: FacultyAssignRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role("faculty", "staff", "hod", "admin", "super_admin", "super admin"))
):
    """
    Assigns faculty to an action.
    """
    from backend.services.faculty_action_engine import update_faculty_action_details
    _require_action_access(db, action_id, current_user)
    actor_name = req.user_name or req.updated_by_name or getattr(current_user, "full_name", None) or getattr(current_user, "username", None) or "Faculty Mentor"
    fac_name = req.assigned_faculty_name or req.faculty_name
    if not fac_name:
        raise HTTPException(status_code=400, detail="assigned_faculty_name is required")
    try:
        return update_faculty_action_details(
            db,
            item_id=action_id,
            assigned_faculty_name=fac_name,
            user_name=actor_name
        )
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))


@router.post("/faculty/actions/{action_id}/status")
def post_status_faculty_endpoint(
    action_id: int,
    req: FacultyStatusRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role("faculty", "staff", "hod", "admin", "super_admin", "super admin"))
):
    """
    Updates action status with validation.
    """
    from backend.services.faculty_action_engine import update_faculty_action_details
    _require_action_access(db, action_id, current_user)
    actor_name = req.user_name or req.updated_by_name or getattr(current_user, "full_name", None) or getattr(current_user, "username", None) or "Faculty Mentor"
    try:
        return update_faculty_action_details(
            db,
            item_id=action_id,
            status=req.status,
            faculty_notes=req.reason,
            user_name=actor_name
        )
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))


@router.post("/faculty/actions/{action_id}/follow-up")
def post_follow_up_endpoint(
    action_id: int,
    req: FacultyFollowUpRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role("faculty", "staff", "hod", "admin", "super_admin", "super admin"))
):
    """
    Schedules a follow-up review date.
    """
    from backend.services.faculty_action_engine import update_faculty_action_details
    _require_action_access(db, action_id, current_user)
    actor_name = req.user_name or req.updated_by_name or getattr(current_user, "full_name", None) or getattr(current_user, "username", None) or "Faculty Mentor"
    try:
        return update_faculty_action_details(
            db,
            item_id=action_id,
            follow_up_date=_clean_optional_date_str(req.follow_up_date),
            next_review_date=_clean_optional_date_str(req.next_review_date),
            faculty_notes=req.note,
            user_name=actor_name
        )
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))


@router.post("/faculty/actions/{action_id}/escalate")
def post_escalate_endpoint(
    action_id: int,
    req: FacultyEscalateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role("faculty", "staff", "hod", "admin", "super_admin", "super admin"))
):
    """
    Escalates an unresolved critical action to HOD.
    """
    from backend.services.faculty_action_engine import escalate_faculty_action
    _require_action_access(db, action_id, current_user)
    actor_name = req.user_name or req.updated_by_name or getattr(current_user, "full_name", None) or getattr(current_user, "username", None) or "Faculty Mentor"
    try:
        return escalate_faculty_action(
            db,
            action_id=action_id,
            escalated_to=req.escalated_to,
            reason=req.reason,
            user_name=actor_name
        )
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))


@router.get("/faculty/actions/{action_id}/timeline")
def get_action_timeline_endpoint(
    action_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role("faculty", "staff", "hod", "admin", "super_admin", "super admin"))
):
    """
    Returns complete chronological event audit trail for an action.
    """
    from backend.services.faculty_action_engine import get_action_timeline
    _require_action_access(db, action_id, current_user)
    return {"action_id": action_id, "timeline": get_action_timeline(db, action_id)}



# ============================================================================
# 3. HOD COMMAND CENTER & BENCHMARKING
# ============================================================================

@router.get("/hod/command-center")
def get_hod_command_center_endpoint(dept_id: Optional[int] = None, db: Session = Depends(get_db)):
    """
    Returns executive metrics for HOD Command Center, Department Health Score & Summary.
    """
    health = calculate_department_health_score(db, dept_id=dept_id)
    summary = get_hod_what_is_happening_summary(db, dept_id=dept_id)

    return {
        "department_health": health,
        "executive_summary": summary
    }

@router.get("/hod/benchmarks")
def get_hod_benchmarks_endpoint(db: Session = Depends(get_db)):
    """
    Returns Department vs Department & Year vs Year Benchmarks.
    """
    return get_institutional_benchmarks(db)

@router.post("/hod/what-if")
def post_what_if_simulator_endpoint(req: WhatIfRequest, db: Session = Depends(get_db)):
    """
    Simulates outcome of participation/growth changes for HOD using real active cohort size.
    """
    from backend.constants import get_test_student_exclusion_clauses
    total_students = db.query(Student).filter(
        (Student.is_active == True) | (Student.is_active.is_(None)),
        *get_test_student_exclusion_clauses(Student),
    ).count()
    return simulate_what_if_scenario(
        current_part_pct=req.current_participation_pct,
        target_part_pct=req.target_participation_pct,
        current_at_risk=req.current_at_risk_count,
        total_students=total_students,
    )

@router.post("/hod/ai-query")
def post_ai_query_endpoint(req: AIQueryRequest, db: Session = Depends(get_db)):
    """
    Natural Language AI Department Query interface using verified DB analytics.
    """
    return answer_ai_department_query(db, query_text=req.query)


# ============================================================================
# 4. SYSTEM ALERT CENTER
# ============================================================================

@router.get("/alerts")
def get_system_alerts_endpoint(db: Session = Depends(get_db)):
    """
    Returns system alerts (Critical, Warning, Attention, Achievement).
    """
    alerts = db.query(SystemAlert).order_by(SystemAlert.id.desc()).all()
    if not alerts:
        # Seed initial priority alerts if empty
        seed_alerts = [
            SystemAlert(
                alert_type="CRITICAL",
                title="3 Students Dropped Performance >20%",
                message="Recent contest & weekly velocity dropped significantly across II Year section A.",
                action_label="Review Action Queue",
                action_route="/faculty/action-center"
            ),
            SystemAlert(
                alert_type="WARNING",
                title="8 Students Inactive for 14+ Days",
                message="No problem solving recorded over the past two weeks.",
                action_label="View Inactive List",
                action_route="/faculty/action-center"
            ),
            SystemAlert(
                alert_type="ATTENTION",
                title="12 Students Weak in Dynamic Programming",
                message="Topic accuracy below department baseline expectation (27% avg).",
                action_label="Assign Practice",
                action_route="/faculty/action-center"
            ),
            SystemAlert(
                alert_type="ACHIEVEMENT",
                title="7 Students Solved 500+ Problems",
                message="Milestone reached in Cyber Security department.",
                action_label="View Spotlight",
                action_route="/leaderboard"
            )
        ]
        for a in seed_alerts:
            db.add(a)
        db.commit()
        alerts = db.query(SystemAlert).order_by(SystemAlert.id.desc()).all()

    return [
        {
            "id": a.id,
            "alert_type": a.alert_type,
            "title": a.title,
            "message": a.message,
            "action_label": a.action_label,
            "action_route": a.action_route,
            "is_read": a.is_read,
            "is_resolved": a.is_resolved,
            "created_at": a.created_at.isoformat() if a.created_at else ""
        } for a in alerts
    ]

@router.post("/alerts/{alert_id}/read")
def mark_alert_read_endpoint(alert_id: int, db: Session = Depends(get_db)):
    alert = db.query(SystemAlert).filter(SystemAlert.id == alert_id).first()
    if alert:
        setattr(alert, "is_read", True)
        db.commit()
    return {"success": True}

@router.post("/alerts/{alert_id}/resolve")
def mark_alert_resolve_endpoint(alert_id: int, db: Session = Depends(get_db)):
    alert = db.query(SystemAlert).filter(SystemAlert.id == alert_id).first()
    if alert:
        setattr(alert, "is_resolved", True)
        setattr(alert, "is_read", True)
        db.commit()
    return {"success": True}
