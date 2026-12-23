from typing import List, Optional, Union, Dict, Any
from datetime import datetime, date, timezone
from sqlalchemy.orm import Session
from backend.models import FacultyActionQueueItem as FacultyActionItem, Student, User
from fastapi import HTTPException

def _normalize_year_variants(year_level: Optional[str]) -> Optional[List[str]]:
    """Map UI/DB year representations (e.g. 'III Year', 'III', '3') to canonical uppercase variants."""
    if not year_level or not isinstance(year_level, str):
        return None
    clean_yl = year_level.strip().upper()
    if clean_yl in ("", "ALL", "ALL YEARS", "ALL_YEARS"):
        return None
    years_map = {
        "I": ["1", "I", "1ST", "I YEAR", "1 YEAR", "YEAR I", "YEAR 1", "1ST YEAR"],
        "II": ["2", "II", "2ND", "II YEAR", "2 YEAR", "YEAR II", "YEAR 2", "2ND YEAR"],
        "III": ["3", "III", "3RD", "III YEAR", "3 YEAR", "YEAR III", "YEAR 3", "3RD YEAR"],
        "IV": ["4", "IV", "4TH", "IV YEAR", "4 YEAR", "YEAR IV", "YEAR 4", "4TH YEAR"],
        "1": ["1", "I", "1ST", "I YEAR", "1 YEAR", "YEAR I", "YEAR 1", "1ST YEAR"],
        "2": ["2", "II", "2ND", "II YEAR", "2 YEAR", "YEAR II", "YEAR 2", "2ND YEAR"],
        "3": ["3", "III", "3RD", "III YEAR", "3 YEAR", "YEAR III", "YEAR 3", "3RD YEAR"],
        "4": ["4", "IV", "4TH", "IV YEAR", "4 YEAR", "YEAR IV", "YEAR 4", "4TH YEAR"],
    }
    if clean_yl in years_map:
        return years_map[clean_yl]
    stripped = clean_yl.replace("YEAR", "").replace("YR", "").strip()
    return years_map.get(stripped, [clean_yl, stripped] if stripped else [clean_yl])


def _apply_action_queue_scope_filters(
    db: Session,
    query: Any,
    department_id: Optional[Union[int, List[int]]] = None,
    faculty_id: Optional[int] = None,
    year_level: Optional[str] = None,
    search: Optional[str] = None,
    assigned_faculty: Optional[str] = None,
) -> Any:
    """Apply shared RBAC, test-record exclusion, department, year, mentor, and search filters."""
    from backend.models import FacultyActionQueueItem, Student, FacultyStudentAssignment
    from sqlalchemy import or_, not_, func

    query = query.filter(
        Student.is_active == True,
        not_(Student.name.like("%TEST%")),
        not_(Student.name.like("%SOLVER%")),
        not_(Student.name.like("STUDENT %")),
        not_(Student.name.like("RACE %")),
        not_(Student.reg_no.like("%TEST%")),
        not_(Student.reg_no.like("%CONCUR%")),
        not_(Student.reg_no.like("%P930%")),
    )

    if faculty_id:
        from backend.services.faculty_assignment_service import FacultyAssignmentService
        assigned_student_ids = FacultyAssignmentService.get_faculty_assigned_student_ids(db, faculty_id)
        if assigned_student_ids:
            query = query.filter(FacultyActionQueueItem.student_id.in_(assigned_student_ids))
        else:
            query = query.filter(FacultyActionQueueItem.student_id == -1)

    if department_id:
        if isinstance(department_id, (list, tuple, set)):
            query = query.filter(Student.department_id.in_(list(department_id)))
        else:
            query = query.filter(Student.department_id == department_id)

    year_variants = _normalize_year_variants(year_level)
    if year_variants:
        query = query.filter(func.upper(func.trim(Student.year_level)).in_(year_variants))

    if assigned_faculty and isinstance(assigned_faculty, str) and assigned_faculty.strip():
        target_fac = assigned_faculty.strip().lower()
        if target_fac == "unassigned":
            query = query.filter(
                or_(
                    FacultyActionQueueItem.assigned_faculty_name.is_(None),
                    func.trim(FacultyActionQueueItem.assigned_faculty_name) == "",
                )
            )
        else:
            assigned_ids_subq = (
                db.query(FacultyStudentAssignment.student_id)
                .join(User, FacultyStudentAssignment.faculty_id == User.id)
                .filter(
                    FacultyStudentAssignment.is_active == True,
                    or_(
                        func.lower(func.trim(User.full_name)) == target_fac,
                        func.lower(func.trim(User.username)) == target_fac,
                    ),
                )
            )
            query = query.filter(
                or_(
                    func.lower(func.trim(FacultyActionQueueItem.assigned_faculty_name)) == target_fac,
                    FacultyActionQueueItem.student_id.in_(assigned_ids_subq),
                )
            )

    if search and isinstance(search, str) and search.strip():
        import re
        raw_s = search.strip()
        search_str = f"%{raw_s}%"
        clean_alphanum = re.sub(r"[^a-zA-Z0-9]", "", raw_s)
        search_clean_str = f"%{clean_alphanum}%" if clean_alphanum else search_str
        query = query.filter(
            or_(
                Student.name.ilike(search_str),
                Student.reg_no.ilike(search_str),
                Student.reg_no.ilike(search_clean_str),
                Student.username.ilike(search_str),
                Student.primary_leetcode_id.ilike(search_str),
                FacultyActionQueueItem.assigned_faculty_name.ilike(search_str),
            )
        )

    return query


class FacultyActionEngine:
    @staticmethod
    def create_action_item(
        db: Session, 
        item_type: str, 
        student_id: int, 
        evidence: str, 
        notes: Optional[str] = None
    ) -> FacultyActionItem:
        item = FacultyActionItem(
            signal_type=item_type,
            student_id=student_id,
            reason=evidence,
            recommended_action="Review and take appropriate action",
            faculty_notes=notes,
            status="OPEN"
        )
        db.add(item)
        db.commit()
        db.refresh(item)
        return item

    @staticmethod
    def get_open_items_for_faculty(db: Session, user: User) -> List[FacultyActionItem]:
        # Based on RBAC, filter what the user can see.
        from backend.services.authorization_service import get_authorized_student_ids
        
        query = db.query(FacultyActionItem).filter(FacultyActionItem.status.in_(["OPEN", "IN_REVIEW", "Pending", "In Progress"]))
        
        authorized_ids = get_authorized_student_ids(db, user)
        if authorized_ids is not None:
            query = query.filter(FacultyActionItem.student_id.in_(authorized_ids))
            
        return query.order_by(FacultyActionItem.created_at.desc()).all()

    @staticmethod
    def update_action_item_status(db: Session, item_id: int, status: str, user: User, notes: Optional[str] = None) -> FacultyActionItem:
        item = db.query(FacultyActionItem).filter(FacultyActionItem.id == item_id).first()
        if not item:
            raise HTTPException(status_code=404, detail="Action item not found")
        
        # Verify access
        from backend.services.authorization_service import get_authorized_student_ids
        authorized_ids = get_authorized_student_ids(db, user)
        if authorized_ids is not None and item.student_id not in authorized_ids:
            raise HTTPException(status_code=403, detail="Not authorized to update this action item")

        if status not in ["OPEN", "IN_REVIEW", "DISMISSED", "ACTIONED", "Pending", "In Progress", "Monitoring", "Completed", "Resolved"]:
            raise HTTPException(status_code=400, detail="Invalid status")
            
        setattr(item, "status", status)
        setattr(item, "faculty_id", user.id)
        if notes:
            setattr(item, "faculty_notes", notes)
            
        db.commit()
        db.refresh(item)
        return item

    @staticmethod
    def get_faculty_kpis(
        db: Session,
        department_id: Optional[Union[int, List[int]]] = None,
        faculty_id: Optional[int] = None,
        year_level: Optional[str] = None,
        search: Optional[str] = None,
        assigned_faculty: Optional[str] = None,
    ) -> dict:
        from backend.models import FacultyActionQueueItem, Student, FacultyStudentAssignment

        # Lean scalar query avoids hydrating hundreds of nested ORM relationships (~40x faster for admin)
        query = db.query(
            FacultyActionQueueItem.id,
            FacultyActionQueueItem.student_id,
            FacultyActionQueueItem.priority,
            FacultyActionQueueItem.status,
            FacultyActionQueueItem.follow_up_date,
            FacultyActionQueueItem.is_escalated,
            FacultyActionQueueItem.assigned_faculty_name,
        ).join(
            Student, FacultyActionQueueItem.student_id == Student.id
        )
        query = _apply_action_queue_scope_filters(
            db,
            query,
            department_id=department_id,
            faculty_id=faculty_id,
            year_level=year_level,
            search=search,
            assigned_faculty=assigned_faculty,
        )

        # Order newest first so student_status tracks the most recent item
        rows = query.order_by(FacultyActionQueueItem.id.desc()).all()

        # Bulk map student_id -> active assigned faculty display name in one fast query
        active_faculty_by_student: Dict[int, str] = {}
        student_ids_set = {r.student_id for r in rows if r.student_id is not None}
        if student_ids_set:
            fac_rows = (
                db.query(FacultyStudentAssignment.student_id, User.full_name, User.username)
                .join(User, FacultyStudentAssignment.faculty_id == User.id)
                .filter(
                    FacultyStudentAssignment.is_active == True,
                    FacultyStudentAssignment.student_id.in_(list(student_ids_set)),
                )
                .all()
            )
            for sid_val, full_nm, uname in fac_rows:
                fac_label = full_nm or uname
                if fac_label and sid_val not in active_faculty_by_student:
                    active_faculty_by_student[sid_val] = fac_label

        # Use per-student HIGHEST priority and latest status to avoid double-counting
        student_priority: dict = {}   # student_id -> highest priority item
        student_status: dict = {}     # student_id -> latest status item
        student_overdue: dict = {}    # student_id -> True if any open follow-up is overdue
        student_escalated: dict = {}  # student_id -> True if any item escalated
        staff_names_set: set = set()
        today_utc = datetime.now(timezone.utc).date()

        PRIORITY_RANK = {"Critical": 4, "High": 3, "Medium": 2, "Low": 1}

        for row in rows:
            sid = row.student_id
            p_val = str(row.priority) if row.priority else "Low"
            p_rank = PRIORITY_RANK.get(p_val, 1)
            existing_p = str((student_priority.get(sid, {}) or {}).get("priority", "Low"))
            existing_rank = PRIORITY_RANK.get(existing_p, 0)
            if p_rank > existing_rank:
                student_priority[sid] = {"priority": p_val, "status": row.status}

            if sid not in student_status:
                student_status[sid] = row.status

            if row.follow_up_date and row.status not in ["Completed", "Resolved"]:
                f_date = row.follow_up_date.date() if isinstance(row.follow_up_date, datetime) else row.follow_up_date
                if f_date < today_utc:
                    student_overdue[sid] = True

            if bool(row.is_escalated):
                student_escalated[sid] = True

            fac_name = active_faculty_by_student.get(sid) or row.assigned_faculty_name
            if fac_name and fac_name.strip():
                staff_names_set.add(fac_name.strip())

        kpis: Dict[str, Any] = {
            "Critical": 0, "High": 0, "Medium": 0, "Low": 0,
            "Pending": 0, "In Progress": 0, "Monitoring": 0, "Completed": 0, "Resolved": 0,
            "Overdue": 0, "Escalated": 0, "total": 0,
            "critical_count": 0, "high_count": 0, "medium_count": 0, "low_count": 0,
            "pending_count": 0, "in_progress_count": 0, "monitoring_count": 0, "completed_count": 0, "resolved_count": 0,
            "overdue_count": 0, "escalated_count": 0,
            "total_actions": len(rows),
            "distinct_students": len(student_priority),
            "immediate_attention_count": 0,
            "staff_options": sorted(staff_names_set),
        }

        for sid, pdata in student_priority.items():
            kpis["total"] += 1
            priority = pdata.get("priority") or "Low"
            status = student_status.get(sid) or "Pending"

            if status not in ("Completed", "Resolved"):
                if priority == "Critical":
                    kpis["Critical"] += 1
                    kpis["critical_count"] += 1
                    kpis["immediate_attention_count"] += 1
                elif priority == "High":
                    kpis["High"] += 1
                    kpis["high_count"] += 1
                elif priority == "Medium":
                    kpis["Medium"] += 1
                    kpis["medium_count"] += 1
                elif priority == "Low":
                    kpis["Low"] += 1
                    kpis["low_count"] += 1

            if status == "Pending":
                kpis["Pending"] += 1
                kpis["pending_count"] += 1
            elif status == "In Progress":
                kpis["In Progress"] += 1
                kpis["in_progress_count"] += 1
            elif status == "Monitoring":
                kpis["Monitoring"] += 1
                kpis["monitoring_count"] += 1
            elif status == "Completed":
                kpis["Completed"] += 1
                kpis["completed_count"] += 1
            elif status == "Resolved":
                kpis["Resolved"] += 1
                kpis["resolved_count"] += 1

        kpis["Overdue"] = len(student_overdue)
        kpis["overdue_count"] = len(student_overdue)
        kpis["Escalated"] = len(student_escalated)
        kpis["escalated_count"] = len(student_escalated)

        return kpis

# Module level alias export
get_faculty_kpis = FacultyActionEngine.get_faculty_kpis


class FacultyActionIngestion:
    """Ingests items from multiple sources into the Faculty Action Queue."""
    
    @staticmethod
    def ingest_risk_threshold_crossing(
        db: Session,
        student_id: int, 
        risk_score: float,
        threshold: float,
        context: dict
    ) -> FacultyActionItem:
        """Create queue item when risk_score > threshold."""
        import json
        
        evidence_data = {
            "risk_score": risk_score,
            "threshold": threshold,
            "calculation_version": context.get("version"),
            "contributing_factors": context.get("factors"),
            "timestamp": datetime.now(timezone.utc).isoformat()
        }
        
        return FacultyActionEngine.create_action_item(
            db=db,
            item_type="RISK_ALERT",
            student_id=student_id,
            evidence=json.dumps(evidence_data)
        )
    
    @staticmethod
    def ingest_integrity_alert(
        db: Session,
        student_id: int, 
        similarity_data: dict
    ) -> FacultyActionItem:
        """Create queue item from integrity scan."""
        import json
        
        return FacultyActionEngine.create_action_item(
            db=db,
            item_type="INTEGRITY_REVIEW",
            student_id=student_id,
            evidence=json.dumps(similarity_data)
        )

    @staticmethod
    def ingest_anomaly_flag(
        db: Session,
        student_id: int,
        anomaly_data: dict
    ) -> FacultyActionItem:
        import json
        return FacultyActionEngine.create_action_item(
            db=db,
            item_type="ANOMALY_FLAG",
            student_id=student_id,
            evidence=json.dumps(anomaly_data)
        )

    @staticmethod
    def ingest_profile_mismatch(
        db: Session,
        student_id: int,
        mismatch_data: dict
    ) -> FacultyActionItem:
        import json
        return FacultyActionEngine.create_action_item(
            db=db,
            item_type="PROFILE_MISMATCH",
            student_id=student_id,
            evidence=json.dumps(mismatch_data)
        )



def get_faculty_actions_list(
    db: Session,
    priority: Optional[str] = None,
    status: Optional[str] = None,
    department_id: Optional[Union[int, List[int]]] = None,
    year_level: Optional[str] = None,
    search: Optional[str] = None,
    limit: int = 50,
    offset: int = 0,
    faculty_id: Optional[int] = None,
    is_overdue: Optional[bool] = None,
    is_escalated: Optional[bool] = None,
    assigned_faculty: Optional[str] = None,
    sort_by: Optional[str] = "priority_score",
    sort_dir: Optional[str] = "desc",
    open_only: Optional[bool] = None,
) -> dict:
    from backend.models import FacultyActionQueueItem, Student, FacultyStudentAssignment
    from sqlalchemy import case
    from sqlalchemy.orm import joinedload

    base_query = db.query(FacultyActionQueueItem).options(
        joinedload(FacultyActionQueueItem.student).joinedload(Student.department),
        joinedload(FacultyActionQueueItem.student).joinedload(Student.stats),
        joinedload(FacultyActionQueueItem.student).joinedload(Student.faculty_assignment).joinedload(FacultyStudentAssignment.faculty)
    ).join(Student, FacultyActionQueueItem.student_id == Student.id)

    # Base scope for total_count (RBAC + valid active students)
    scoped_base = _apply_action_queue_scope_filters(db, base_query, faculty_id=faculty_id)
    total_count = scoped_base.count()

    # Apply interactive filters
    query = _apply_action_queue_scope_filters(
        db,
        base_query,
        department_id=department_id,
        faculty_id=faculty_id,
        year_level=year_level,
        search=search,
        assigned_faculty=assigned_faculty,
    )

    if priority and isinstance(priority, str) and priority.upper() not in ["ALL", ""]:
        prio_list = [p.strip() for p in priority.split(",") if p.strip()]
        if len(prio_list) > 1:
            query = query.filter(FacultyActionQueueItem.priority.in_(prio_list))
        elif prio_list:
            query = query.filter(FacultyActionQueueItem.priority == prio_list[0])
    if status and isinstance(status, str) and status.upper() not in ["ALL", ""]:
        status_list = [st.strip() for st in status.split(",") if st.strip()]
        if len(status_list) > 1:
            query = query.filter(FacultyActionQueueItem.status.in_(status_list))
        elif status_list:
            query = query.filter(FacultyActionQueueItem.status == status_list[0])
    if is_overdue:
        today_utc = datetime.now(timezone.utc)
        query = query.filter(
            FacultyActionQueueItem.follow_up_date.isnot(None),
            FacultyActionQueueItem.follow_up_date < today_utc,
            FacultyActionQueueItem.status.not_in(["Completed", "Resolved"]),
        )
    if is_escalated:
        query = query.filter(FacultyActionQueueItem.is_escalated == True)
    if open_only:
        query = query.filter(FacultyActionQueueItem.status.not_in(["Completed", "Resolved"]))

    filtered_count = query.count()
    status_order = case(
        (FacultyActionQueueItem.status.in_(["Pending", "In Progress", "Monitoring"]), 0),
        else_=1
    )

    is_asc = (sort_dir or "desc").strip().lower() == "asc"
    clean_sort = (sort_by or "priority_score").strip().lower()
    if clean_sort == "student_name":
        primary_order = Student.name.asc() if is_asc else Student.name.desc()
        order_clauses = [primary_order, FacultyActionQueueItem.priority_score.desc()]
    elif clean_sort == "status":
        primary_order = FacultyActionQueueItem.status.asc() if is_asc else FacultyActionQueueItem.status.desc()
        order_clauses = [primary_order, FacultyActionQueueItem.priority_score.desc()]
    elif clean_sort == "created_at":
        primary_order = FacultyActionQueueItem.created_at.asc() if is_asc else FacultyActionQueueItem.created_at.desc()
        order_clauses = [primary_order]
    else:
        score_order = FacultyActionQueueItem.priority_score.asc() if is_asc else FacultyActionQueueItem.priority_score.desc()
        order_clauses = [status_order.asc(), score_order, FacultyActionQueueItem.created_at.desc()]

    raw_items = query.order_by(*order_clauses).offset(offset).limit(limit).all()

    now_utc = datetime.now(timezone.utc)
    today_date = now_utc.date()
    formatted_items = []
    for item in raw_items:
        s = item.student
        stats = getattr(s, "stats", None) if s else None
        dept = getattr(s, "department", None) if s else None

        is_overdue_val = False
        days_overdue_val = 0
        if item.follow_up_date and item.status not in ["Completed", "Resolved"]:
            f_date = item.follow_up_date.date() if isinstance(item.follow_up_date, datetime) else item.follow_up_date
            if f_date < today_date:
                is_overdue_val = True
                days_overdue_val = (today_date - f_date).days

        assigned_fac = None
        if s and getattr(s, "faculty_assignment", None) and getattr(s.faculty_assignment, "is_active", False):
            f_user = getattr(s.faculty_assignment, "faculty", None)
            if f_user:
                assigned_fac = f_user.full_name or f_user.username

        if not assigned_fac:
            assigned_fac = item.assigned_faculty_name

        last_active_days_ago = 0
        ref_dt = None
        if stats:
            ref_dt = getattr(stats, "last_successful_sync", None) or getattr(stats, "last_updated", None)
        if not ref_dt and item.updated_at:
            ref_dt = item.updated_at
        if ref_dt:
            if ref_dt.tzinfo is None:
                ref_dt = ref_dt.replace(tzinfo=timezone.utc)
            last_active_days_ago = max(0, (now_utc - ref_dt).days)

        formatted_items.append({
            "id": item.id,
            "student_id": item.student_id,
            "student_name": s.name if s else "Unknown Student",
            "reg_no": s.reg_no if s else "",
            "phone_number": getattr(s, "phone_number", "") or "",
            "leetcode_username": (getattr(s, "username", "") or getattr(s, "primary_leetcode_id", "")) if s else "",
            "department_name": dept.name if dept else (getattr(s, 'department_name', '') if s else ""),
            "department_code": dept.code if dept else (getattr(s, 'department_code', '') if s else ""),
            "year_level": s.year_level if s else "",
            "signal_type": item.signal_type,
            "priority": item.priority or "Medium",
            "priority_score": item.priority_score or 50,
            "priority_score_reason": item.reason or "",
            "status": item.status or "Pending",
            "recommended_action": item.recommended_action or "",
            "assigned_faculty_name": assigned_fac,
            "due_date": item.due_date.isoformat() if item.due_date else None,
            "follow_up_date": item.follow_up_date.isoformat() if item.follow_up_date else None,
            "next_review_date": item.next_review_date.isoformat() if item.next_review_date else None,
            "is_escalated": item.is_escalated or False,
            "escalated_to": item.escalated_to,
            "action_taken": item.action_taken,
            "faculty_notes": item.faculty_notes,
            "evidence_remarks": item.evidence_remarks,
            "is_overdue_followup": is_overdue_val,
            "days_overdue": days_overdue_val,
            "created_at": item.created_at.isoformat() if item.created_at else "",
            "updated_at": item.updated_at.isoformat() if item.updated_at else "",
            "total_solved": stats.total_solved if stats and stats.total_solved is not None else 0,
            "easy_solved": stats.easy_solved if stats and stats.easy_solved is not None else 0,
            "medium_solved": stats.medium_solved if stats and stats.medium_solved is not None else 0,
            "hard_solved": stats.hard_solved if stats and stats.hard_solved is not None else 0,
            "current_rating": round(float(stats.contest_rating), 1) if stats and stats.contest_rating is not None else None,
            "contests_attended": stats.attended_contests_count if stats and hasattr(stats, 'attended_contests_count') and stats.attended_contests_count else 0,
            "max_streak": stats.max_streak if stats and stats.max_streak is not None else 0,
            "last_active_days_ago": last_active_days_ago,
        })

    total_pages = max(1, (filtered_count + limit - 1) // limit) if limit > 0 else 1

    return {
        "items": formatted_items,
        "total": filtered_count,
        "total_count": total_count,
        "filtered_count": filtered_count,
        "total_pages": total_pages,
        "page": (offset // limit) + 1 if limit > 0 else 1,
        "page_size": limit
    }

def detect_and_sync_faculty_signals(db: Session, force: bool = False, faculty_id: Optional[int] = None) -> dict:
    """Create/update FacultyActionQueueItem signals for students in bulk (avoids N+1 queries)."""
    from backend.models import Student, FacultyActionQueueItem, LeetCodeProfileStats, FacultyStudentAssignment
    from sqlalchemy import not_
    from sqlalchemy.orm import joinedload

    student_query = db.query(Student).options(
        joinedload(Student.stats),
        joinedload(Student.faculty_assignment).joinedload(FacultyStudentAssignment.faculty),
    ).filter(
        Student.is_active == True,
        not_(Student.name.like("%TEST%")),
        not_(Student.name.like("%SOLVER%")),
        not_(Student.name.like("STUDENT %")),
        not_(Student.name.like("RACE %")),
        not_(Student.reg_no.like("%TEST%")),
        not_(Student.reg_no.like("%CONCUR%")),
        not_(Student.reg_no.like("%P930%"))
    )
    if faculty_id:
        from backend.services.faculty_assignment_service import FacultyAssignmentService
        assigned_ids = FacultyAssignmentService.get_faculty_assigned_student_ids(db, faculty_id)
        if assigned_ids:
            student_query = student_query.filter(Student.id.in_(assigned_ids))
        else:
            return {"status": "success", "created": 0, "updated": 0, "resolved": 0, "note": "No assigned students found"}

    students = student_query.all()
    if not students:
        return {"status": "success", "created": 0, "updated": 0, "resolved": 0}

    student_ids = [s.id for s in students]

    # Batch-load existing queue items for all scoped students (single query)
    existing_items = db.query(FacultyActionQueueItem).filter(
        FacultyActionQueueItem.student_id.in_(student_ids)
    ).all()

    live_by_student: Dict[int, FacultyActionQueueItem] = {}
    open_by_student: Dict[int, List[FacultyActionQueueItem]] = {}
    for q_item in existing_items:
        if q_item.contest_id == "live" and q_item.student_id not in live_by_student:
            live_by_student[q_item.student_id] = q_item
        if q_item.status in ("Pending", "In Progress", "Monitoring"):
            open_by_student.setdefault(q_item.student_id, []).append(q_item)

    created_count = 0
    updated_count = 0
    resolved_count = 0
    now_utc = datetime.now(timezone.utc)

    for student in students:
        stats = getattr(student, "stats", None)
        solved = stats.total_solved if stats and stats.total_solved is not None else 0

        assigned_fac_name = None
        if getattr(student, "faculty_assignment", None) and getattr(student.faculty_assignment, "is_active", False):
            f_user = getattr(student.faculty_assignment, "faculty", None)
            if f_user:
                assigned_fac_name = f_user.full_name or f_user.username

        if solved >= 25:
            for prev in open_by_student.get(student.id, []):
                setattr(prev, "status", "Resolved")
                setattr(prev, "action_taken", f"Target achieved: Student actively solving DSA ({solved} solved).")
                setattr(prev, "resolved_at", now_utc)
                setattr(prev, "updated_at", now_utc)
                resolved_count += 1
            continue

        if solved == 0:
            prio = "Critical"
            score = 95
            sig_type = "LOW_SOLVE_COUNT"
            reason = f"Student {student.name} ({student.reg_no or 'N/A'}) has 0 solved problems on LeetCode. Immediate onboarding & 1-on-1 mentoring required."
            rec_action = "Schedule 1-on-1 mentoring session, assist with LeetCode onboarding, and assign 3 beginner practice problems."
        elif solved < 10:
            prio = "High"
            score = 75
            sig_type = "PERFORMANCE_DROP"
            reason = f"Student {student.name} has solved only {solved} problem(s). Requires guided DSA mentoring."
            rec_action = "Assign curated Easy topics (Arrays, Strings) and track weekly practice progression."
        else:
            prio = "Medium"
            score = 50
            sig_type = "WEAK_TOPIC"
            reason = f"Student {student.name} solved count ({solved}) is below cohort benchmark (25+)."
            rec_action = "Provide structured learning roadmap and conduct bi-weekly progress review."

        existing = live_by_student.get(student.id)

        if not existing:
            item = FacultyActionQueueItem(
                student_id=student.id,
                priority=prio,
                priority_score=score,
                signal_type=sig_type,
                contest_id="live",
                reason=reason,
                recommended_action=rec_action,
                assigned_faculty_name=assigned_fac_name,
                status="Pending",
                category="PERFORMANCE_DROP",
                created_at=now_utc
            )
            db.add(item)
            created_count += 1
        else:
            setattr(existing, "priority", prio)
            setattr(existing, "priority_score", score)
            setattr(existing, "signal_type", sig_type)
            setattr(existing, "reason", reason)
            setattr(existing, "recommended_action", rec_action)
            if assigned_fac_name:
                setattr(existing, "assigned_faculty_name", assigned_fac_name)
            if existing.status == "Resolved":
                setattr(existing, "status", "Pending")
            setattr(existing, "updated_at", now_utc)
            updated_count += 1

    try:
        db.commit()
    except Exception as e:
        db.rollback()
        return {"status": "error", "error": str(e), "created": 0, "updated": 0, "resolved": 0}

    return {"status": "success", "created": created_count, "updated": updated_count, "resolved": resolved_count}


def get_what_needs_attention_items(db, user=None):
    """Return active attention queue items from DB respecting optional RBAC user scope."""
    from backend.models import FacultyActionQueueItem, Student
    from backend.services.authorization_service import get_authorized_student_ids

    query = db.query(FacultyActionQueueItem).join(
        Student, FacultyActionQueueItem.student_id == Student.id
    ).filter(
        Student.is_active == True,
        FacultyActionQueueItem.status.in_(["OPEN", "IN_REVIEW", "Pending", "In Progress", "Monitoring"]),
    )
    if user is not None:
        authorized_ids = get_authorized_student_ids(db, user)
        if authorized_ids is not None:
            query = query.filter(FacultyActionQueueItem.student_id.in_(authorized_ids))

    rows = query.order_by(FacultyActionQueueItem.priority_score.desc()).all()
    items = [
        {
            "id": row.id,
            "student_id": row.student_id,
            "priority": row.priority,
            "priority_score": row.priority_score,
            "signal_type": row.signal_type,
            "status": row.status,
            "reason": row.reason,
            "recommended_action": row.recommended_action,
        }
        for row in rows
    ]
    return {
        "total_attention_items": len(items),
        "critical_count": sum(1 for i in items if str(i["priority"]).lower() == "critical"),
        "high_count": sum(1 for i in items if str(i["priority"]).lower() == "high"),
        "medium_count": sum(1 for i in items if str(i["priority"]).lower() == "medium"),
        "items": items,
    }


def create_faculty_intervention(
    db: Session,
    student_id: int,
    faculty_id: Optional[int] = None,
    title: Optional[str] = None,
    reason: Optional[str] = None,
    assigned_topics: Optional[List[str]] = None,
    priority: str = "Medium",
    target_problem_count: int = 5,
    action_taken: Optional[str] = None,
    notes: Optional[str] = None,
):
    """Persist a real FacultyIntervention row in the database."""
    from backend.models import FacultyIntervention

    intervention = FacultyIntervention(
        student_id=student_id,
        faculty_id=faculty_id,
        title=title or action_taken or "Faculty Mentoring Intervention",
        reason=reason or notes or action_taken or "Targeted mentoring follow-up",
        assigned_topics=assigned_topics or [],
        priority=priority,
        target_problem_count=target_problem_count,
        improvement_notes=notes,
        status="Pending",
    )
    db.add(intervention)
    db.commit()
    db.refresh(intervention)
    return intervention


def calculate_intervention_effectiveness(db: Session, student_id: Optional[int] = None) -> dict:
    """Calculate real DB-backed intervention metrics with no hardcoded estimates."""
    from backend.models import FacultyIntervention

    query = db.query(FacultyIntervention)
    if student_id is not None:
        query = query.filter(FacultyIntervention.student_id == student_id)
    rows = query.all()
    total = len(rows)
    resolved = sum(1 for r in rows if r.status in ("Completed", "Resolved"))
    effectiveness_score = round((resolved / total) * 100.0, 1) if total > 0 else None
    return {
        "total_interventions": total,
        "resolved_interventions": resolved,
        "pending_interventions": total - resolved,
        "effectiveness_score": effectiveness_score,
        "status": "active" if total > 0 else "empty",
    }

def update_faculty_action_details(
    db: Session,
    item_id: int,
    status: Optional[str] = None,
    assigned_faculty_name: Optional[str] = None,
    action_taken: Optional[str] = None,
    faculty_notes: Optional[str] = None,
    evidence_remarks: Optional[str] = None,
    follow_up_date: Optional[Union[str, date, datetime]] = None,
    next_review_date: Optional[Union[str, date, datetime]] = None,
    user_name: str = "Faculty Mentor",
    faculty_id: Optional[int] = None
) -> dict:
    from backend.models import FacultyActionQueueItem, FacultyActionAuditLog
    from datetime import datetime, date, timezone

    item = db.query(FacultyActionQueueItem).filter(FacultyActionQueueItem.id == item_id).first()
    if not item:
        raise ValueError(f"Action item {item_id} not found")

    if status and status != item.status:
        audit = FacultyActionAuditLog(
            action_id=item.id,
            user_name=user_name,
            event_type="STATUS_CHANGED",
            previous_value=str(item.status),
            new_value=str(status)
        )
        db.add(audit)
        setattr(item, "status", status)
        if status in ["Completed", "Resolved"]:
            setattr(item, "resolved_at", datetime.now(timezone.utc))

    if assigned_faculty_name and assigned_faculty_name != item.assigned_faculty_name:
        audit = FacultyActionAuditLog(
            action_id=item.id,
            user_name=user_name,
            event_type="FACULTY_ASSIGNED",
            previous_value=str(item.assigned_faculty_name or "Unassigned"),
            new_value=str(assigned_faculty_name)
        )
        db.add(audit)
        setattr(item, "assigned_faculty_name", assigned_faculty_name)

    if faculty_id:
        setattr(item, "faculty_id", faculty_id)

    if action_taken:
        setattr(item, "action_taken", action_taken)

    if faculty_notes:
        audit = FacultyActionAuditLog(
            action_id=item.id,
            user_name=user_name,
            event_type="NOTE_ADDED",
            reason=faculty_notes
        )
        db.add(audit)
        setattr(item, "faculty_notes", faculty_notes)

    if evidence_remarks:
        setattr(item, "evidence_remarks", evidence_remarks)

    if follow_up_date:
        try:
            if isinstance(follow_up_date, datetime):
                setattr(item, "follow_up_date", follow_up_date)
            elif isinstance(follow_up_date, date):
                setattr(item, "follow_up_date", datetime.combine(follow_up_date, datetime.min.time(), tzinfo=timezone.utc))
            else:
                dt = datetime.fromisoformat(follow_up_date)
                setattr(item, "follow_up_date", dt)
        except Exception:
            pass

    if next_review_date:
        try:
            if isinstance(next_review_date, datetime):
                setattr(item, "next_review_date", next_review_date)
            elif isinstance(next_review_date, date):
                setattr(item, "next_review_date", datetime.combine(next_review_date, datetime.min.time(), tzinfo=timezone.utc))
            else:
                dt = datetime.fromisoformat(next_review_date)
                setattr(item, "next_review_date", dt)
        except Exception:
            pass

    setattr(item, "updated_at", datetime.now(timezone.utc))
    db.commit()
    db.refresh(item)
    return {"status": "success", "item_id": item.id}


def get_action_timeline(db: Session, action_id: int) -> list:
    from backend.models import FacultyActionAuditLog
    logs = db.query(FacultyActionAuditLog).filter(FacultyActionAuditLog.action_id == action_id).order_by(FacultyActionAuditLog.id.asc()).all()
    timeline = []
    for l in logs:
        ts = l.created_at.isoformat() if l.created_at else ""
        timeline.append({
            "id": l.id,
            "event_type": l.event_type,
            "user_name": l.user_name,
            "previous_value": l.previous_value,
            "new_value": l.new_value,
            "reason": l.reason,
            "created_at": ts,
            "timestamp": ts,
        })
    return timeline


def escalate_faculty_action(
    db: Session,
    action_id: int,
    escalated_to: str,
    reason: str,
    user_name: str = "Faculty Mentor"
) -> dict:
    from backend.models import FacultyActionQueueItem, FacultyActionAuditLog
    from datetime import datetime, timezone

    item = db.query(FacultyActionQueueItem).filter(FacultyActionQueueItem.id == action_id).first()
    if not item:
        raise ValueError(f"Action item {action_id} not found")

    setattr(item, "is_escalated", True)
    setattr(item, "escalated_to", escalated_to)
    setattr(item, "escalated_at", datetime.now(timezone.utc))
    setattr(item, "updated_at", datetime.now(timezone.utc))

    audit = FacultyActionAuditLog(
        action_id=item.id,
        user_name=user_name,
        event_type="ESCALATED",
        new_value=escalated_to,
        reason=reason
    )
    db.add(audit)
    db.commit()
    db.refresh(item)
    return {"status": "success", "action_id": item.id, "escalated_to": escalated_to}




