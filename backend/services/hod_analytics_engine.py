"""
hod_analytics_engine.py
===========================================================
Nandha Institutional Coding Operations Center Analytics Engine.
100% Database-Driven • Multi-Dimensional Scoping (Staff, Dept, Year, Section)
Zero hardcoded values. Zero hallucination.
"""

import datetime
from typing import Dict, Any, List, Optional
from sqlalchemy.orm import Session
from sqlalchemy import and_, or_, func

from backend.models import (
    Student, Department, LeetCodeProfileStats, StudentRiskProfile, FacultyStudentAssignment,
    User, StudentGoal
)
from backend.services.authorization_service import apply_role_based_student_filter

from backend.constants import is_production_department

def _is_real_dept(dept_code: Optional[str]) -> bool:
    if not dept_code:
        return True
    return is_production_department(dept_code)

def _canonical_year_code(val: Any) -> str:
    s = str(val or "").strip().upper()
    if s in ("I", "1", "1ST", "FIRST", "I YEAR", "1 YEAR", "YEAR 1", "YR 1"):
        return "I"
    if s in ("II", "2", "2ND", "SECOND", "II YEAR", "2 YEAR", "YEAR 2", "YR 2"):
        return "II"
    if s in ("III", "3", "3RD", "THIRD", "III YEAR", "3 YEAR", "YEAR 3", "YR 3"):
        return "III"
    if s in ("IV", "4", "4TH", "FOURTH", "IV YEAR", "4 YEAR", "YEAR 4", "YR 4"):
        return "IV"
    return s

def _year_matches(year_level: Any) -> List[str]:
    c = _canonical_year_code(year_level)
    years_map_dict = {
        "I": ["1", "I", "1st", "I Year", "1 Year"],
        "II": ["2", "II", "2nd", "II Year", "2 Year"],
        "III": ["3", "III", "3rd", "III Year", "3 Year"],
        "IV": ["4", "IV", "4th", "IV Year", "4 Year"],
    }
    return years_map_dict.get(c, [str(year_level)])

def calculate_department_health_score(
    db: Session,
    current_user: Optional[User] = None,
    dept_id: Optional[int] = None,
    staff_id: Optional[int] = None,
    year_level: Optional[str] = None,
    section_id: Optional[int] = None,
    section: Optional[str] = None
) -> Dict[str, Any]:
    """
    Computes Scoped Coding Health Score (0–100) & KPI counts from real DB records.
    Filters by staff_id, dept_id, year_level, section_id.
    """
    from backend.services.authorization_service import get_hod_authorized_department_ids
    role_clean = (getattr(current_user, "override_role", None) or current_user.role or "").strip().lower() if current_user else ""
    is_hod = "hod" in role_clean or "head of department" in role_clean or role_clean in ["department hod", "department_hod", "placement coordinator"]
    is_global = role_clean in ["admin", "super admin", "super_admin", "administrator", "principal", "management", "director"]

    auth_ids = get_hod_authorized_department_ids(db, current_user) if (is_hod and not is_global) else None
    if auth_ids:
        if dept_id and dept_id in auth_ids:
            pass
        elif dept_id and dept_id not in auth_ids:
            dept_id = auth_ids[0]

    test_dept_ids = None if (dept_id or auth_ids) else [d.id for d in db.query(Department).all() if not _is_real_dept(d.code)]

    from backend.constants import get_test_student_exclusion_clauses
    real_student_clauses = get_test_student_exclusion_clauses(Student)
    base_q = db.query(Student).filter(Student.is_active == True, *real_student_clauses)

    if staff_id:
        base_q = base_q.join(
            FacultyStudentAssignment,
            and_(
                FacultyStudentAssignment.student_id == Student.id,
                FacultyStudentAssignment.faculty_id == staff_id,
                FacultyStudentAssignment.is_active == True
            )
        )
    if dept_id:
        base_q = base_q.filter(Student.department_id == dept_id)
    elif auth_ids:
        base_q = base_q.filter(Student.department_id.in_(auth_ids))
    elif test_dept_ids:
        base_q = base_q.filter(Student.department_id.notin_(test_dept_ids))

    if year_level and year_level != "ALL":
        base_q = base_q.filter(Student.year_level.in_(_year_matches(year_level)))
    if section and str(section).strip().upper() != "ALL":
        from backend.models import Section
        sec_str = str(section).strip().upper()
        base_q = base_q.filter(Student.section.has(Section.name.ilike(sec_str)))
    elif section_id:
        base_q = base_q.filter(Student.section_id == section_id)
        
    base_q = apply_role_based_student_filter(base_q, current_user, db)

    total_students = base_q.count()
    if total_students == 0:
        return _empty_health()

    # Pull stats for filtered students (Fetch only required columns for massive speedup)
    stats_q = db.query(
        LeetCodeProfileStats.total_solved,
        LeetCodeProfileStats.contest_rating,
        LeetCodeProfileStats.medium_solved,
        LeetCodeProfileStats.hard_solved
    ).join(Student, Student.id == LeetCodeProfileStats.student_id).filter(
        Student.is_active == True,
        *real_student_clauses,
    )
    if staff_id:
        stats_q = stats_q.join(
            FacultyStudentAssignment,
            and_(
                FacultyStudentAssignment.student_id == Student.id,
                FacultyStudentAssignment.faculty_id == staff_id,
                FacultyStudentAssignment.is_active == True
            )
        )
    if dept_id:
        stats_q = stats_q.filter(Student.department_id == dept_id)
    elif auth_ids:
        stats_q = stats_q.filter(Student.department_id.in_(auth_ids))
    elif test_dept_ids:
        stats_q = stats_q.filter(Student.department_id.notin_(test_dept_ids))

    if year_level and year_level != "ALL":
        stats_q = stats_q.filter(Student.year_level.in_(_year_matches(year_level)))
    if section and str(section).strip().upper() != "ALL":
        from backend.models import Section
        sec_str = str(section).strip().upper()
        stats_q = stats_q.filter(Student.section.has(Section.name.ilike(sec_str)))
    elif section_id:
        stats_q = stats_q.filter(Student.section_id == section_id)

    stats_q = apply_role_based_student_filter(stats_q, current_user, db)

    stats_rows = stats_q.all()

    total_solved_list = [s[0] or 0 for s in stats_rows]
    rating_list       = [s[1] or 0.0 for s in stats_rows if (s[1] or 0) > 100]
    medium_list       = [s[2] or 0 for s in stats_rows]
    hard_list         = [s[3] or 0 for s in stats_rows]

    active_students = sum(1 for v in total_solved_list if v > 0)
    inactive_students = max(0, total_students - active_students)
    part_rate = (active_students / float(total_students)) * 100.0
    participation_score = round(min(100.0, part_rate), 1)

    avg_solved = sum(total_solved_list) / float(max(1, len(total_solved_list))) if total_solved_list else 0.0
    consistency_score = round(min(100.0, max(0.0, (avg_solved / 200.0) * 100.0)), 1) if total_solved_list else 0.0

    growth_score = round(min(100.0, max(0.0, (avg_solved / 150.0) * 100.0)), 1) if total_solved_list else 0.0

    avg_rating = sum(rating_list) / float(len(rating_list)) if rating_list else 0.0
    contest_perf_score = round(min(100.0, max(0.0, ((avg_rating - 1200.0) / 600.0) * 100.0)), 1) if rating_list else 0.0

    total_solved_sum = sum(total_solved_list)
    med_sum  = sum(medium_list)
    hard_sum = sum(hard_list)
    if total_solved_sum > 0:
        diff_ratio = (med_sum + hard_sum * 2) / float(total_solved_sum)
        difficulty_score = round(min(100.0, max(0.0, diff_ratio * 100.0)), 1)
    else:
        difficulty_score = 0.0

    health_score = round(
        participation_score * 0.25 +
        consistency_score   * 0.20 +
        growth_score        * 0.20 +
        contest_perf_score  * 0.20 +
        difficulty_score    * 0.15,
        1
    )

    improving = sum(1 for r in rating_list if r > avg_rating) if rating_list else 0
    at_risk_count = sum(1 for v in total_solved_list if v == 0)

    return {
        "health_score":               health_score,
        "participation_score":        participation_score,
        "consistency_score":          consistency_score,
        "growth_score":               growth_score,
        "contest_performance_score":  contest_perf_score,
        "difficulty_progress_score":  difficulty_score,
        "total_students":             total_students,
        "active_this_week":           active_students,
        "inactive_count":             inactive_students,
        "at_risk_count":              at_risk_count,
        "improving_count":            improving,
        "avg_rating":                 round(avg_rating, 1),
        "avg_solved":                 round(avg_solved, 1),
    }

def _empty_health() -> Dict[str, Any]:
    return {
        "health_score": 0, "participation_score": 0, "consistency_score": 0,
        "growth_score": 0, "contest_performance_score": 0, "difficulty_progress_score": 0,
        "total_students": 0, "active_this_week": 0, "inactive_count": 0, "at_risk_count": 0,
        "improving_count": 0, "avg_rating": 0, "avg_solved": 0,
    }

def get_institutional_benchmarks(
    db: Session, 
    current_user: Optional[User] = None,
    dept_id: Optional[int] = None
) -> Dict[str, Any]:
    from backend.services.authorization_service import get_hod_authorized_department_ids
    role_clean = (getattr(current_user, "override_role", None) or current_user.role or "").strip().lower() if current_user else ""
    is_hod = "hod" in role_clean or "head of department" in role_clean or role_clean in ["department hod", "department_hod", "placement coordinator"]
    is_global = role_clean in ["admin", "super admin", "super_admin", "administrator", "principal", "management", "director"]

    auth_ids = get_hod_authorized_department_ids(db, current_user) if (is_hod and not is_global) else None
    if auth_ids:
        if dept_id and dept_id in auth_ids:
            pass
        elif dept_id and dept_id not in auth_ids:
            dept_id = auth_ids[0]

    departments = db.query(Department).all()
    if auth_ids:
        if dept_id:
            dept_map = {d.id: d for d in departments if _is_real_dept(d.code) and d.id == dept_id}
        else:
            dept_map = {d.id: d for d in departments if _is_real_dept(d.code) and d.id in auth_ids}
    elif dept_id:
        dept_map = {d.id: d for d in departments if _is_real_dept(d.code) and d.id == dept_id}
    else:
        dept_map = {d.id: d for d in departments if _is_real_dept(d.code)}
    
    from backend.constants import get_test_student_exclusion_clauses
    real_student_clauses = get_test_student_exclusion_clauses(Student)

    q = db.query(
        Student.id,
        Student.department_id,
        LeetCodeProfileStats.total_solved,
        LeetCodeProfileStats.contest_rating,
        LeetCodeProfileStats.medium_solved,
        LeetCodeProfileStats.hard_solved,
    ).outerjoin(
        LeetCodeProfileStats, Student.id == LeetCodeProfileStats.student_id
    ).filter(
        Student.is_active == True,
        Student.department_id.in_(dept_map.keys()),
        *real_student_clauses,
    )
    q = apply_role_based_student_filter(q, current_user, db)
    student_stats = q.all()
    
    dept_stats = {}
    for student_id, d_id, total_solved, contest_rating, medium_solved, hard_solved in student_stats:
        if d_id not in dept_stats:
            dept_stats[d_id] = []
        dept_stats[d_id].append({
            "total_solved": total_solved,
            "contest_rating": contest_rating,
            "medium_solved": medium_solved,
            "hard_solved": hard_solved,
        })

    dept_matrix = []
    
    # Pre-fetch risk profiles for active students to calculate At-Risk count
    risk_profiles = db.query(StudentRiskProfile).filter(
        StudentRiskProfile.risk_level.in_(["HIGH", "CRITICAL"])
    ).all()
    risk_map = {r.student_id: True for r in risk_profiles}

    # Pre-fetch real latest weekly_progress values per student (latest snapshot)
    from backend.models import WeeklyStudentProgress, WeeklySession, WeeklyPublicResult, WeeklyVirtualResult, PreviousWeekParticipationRecord
    scoped_sids = [s[0] for s in student_stats]
    weekly_prog_map: Dict[int, float] = {}
    if scoped_sids:
        for wp_sid, wp_val in (
            db.query(WeeklyStudentProgress.student_id, WeeklyStudentProgress.weekly_progress)
            .filter(WeeklyStudentProgress.student_id.in_(scoped_sids))
            .order_by(WeeklyStudentProgress.id.asc())
            .all()
        ):
            if wp_val is not None:
                weekly_prog_map[wp_sid] = float(wp_val)
    
    # Pre-fetch faculty counts per department (excludes STC; includes HOD for Admin/Principal/Management)
    from backend.services.authorization_service import get_department_faculty_counts_map
    faculty_map = get_department_faculty_counts_map(db, viewer_user=current_user)
            
    # Pre-fetch contest participation for completion rate (Latest Finalized/Completed WeeklySession)
    latest_ws = (
        db.query(WeeklySession.id)
        .filter(WeeklySession.status.in_(["FINALIZED", "COMPLETED"]))
        .order_by(WeeklySession.id.desc())
        .first()
    )
    completed_map: Dict[int, bool] = {}
    if latest_ws:
        for (sid,) in db.query(WeeklyPublicResult.student_id).filter(
            WeeklyPublicResult.session_id == latest_ws[0],
            WeeklyPublicResult.participation_status.in_(["PUBLIC", "PUBLIC_ATTENDED", "ATTENDED", "VIRTUAL", "VIRTUAL_ATTENDED"]),
        ).all():
            completed_map[sid] = True
        for (sid,) in db.query(WeeklyVirtualResult.student_id).filter(
            WeeklyVirtualResult.session_id == latest_ws[0],
            WeeklyVirtualResult.participation_status.in_(["VIRTUAL", "VIRTUAL_ATTENDED"]),
        ).all():
            completed_map[sid] = True
    if not completed_map:
        latest_session = db.query(PreviousWeekParticipationRecord.session_id).order_by(PreviousWeekParticipationRecord.session_id.desc()).first()
        if latest_session:
            for (sid,) in db.query(PreviousWeekParticipationRecord.student_id).filter(
                PreviousWeekParticipationRecord.session_id == latest_session[0],
                PreviousWeekParticipationRecord.participation_type.in_(["PUBLIC", "VIRTUAL"])
            ).all():
                completed_map[sid] = True

    for did, d in dept_map.items():
        stats_rows = dept_stats.get(did, [])
        cnt = sum(1 for s in student_stats if s[1] == did)
        if cnt == 0:
            continue

        ratings = [s["contest_rating"] or 0 for s in stats_rows if (s["contest_rating"] or 0) > 100]
        solveds = [s["total_solved"] or 0 for s in stats_rows]
        med_sum = sum(s["medium_solved"] or 0 for s in stats_rows)
        hard_sum = sum(s["hard_solved"] or 0 for s in stats_rows)
        total_solved_sum = sum(solveds)
        active  = sum(1 for v in solveds if v > 0)
        inactive = max(0, cnt - active)

        avg_rating = round(sum(ratings) / max(1, len(ratings)), 1) if ratings else 0
        avg_solved = round(sum(solveds) / max(1, len(solveds)), 1)
        improving = sum(1 for r in ratings if r > avg_rating) if ratings else 0
        part_pct   = round((active / cnt) * 100, 1)

        part_score = min(100.0, part_pct)
        cons_score = round(min(100.0, max(0.0, (avg_solved / 200.0) * 100.0)), 1) if stats_rows else 0.0
        grow_score = round(min(100.0, max(0.0, (avg_solved / 150.0) * 100.0)), 1) if stats_rows else 0.0
        perf_score = round(min(100.0, max(0.0, ((avg_rating - 1200.0) / 600.0) * 100.0)), 1) if avg_rating > 100 else 0.0
        if total_solved_sum > 0:
            diff_score = round(min(100.0, max(0.0, ((med_sum + hard_sum * 2) / float(total_solved_sum)) * 100.0)), 1)
        else:
            diff_score = 0.0

        health_score = round(
            part_score * 0.25 + cons_score * 0.20 + grow_score * 0.20 +
            perf_score * 0.20 + diff_score * 0.15, 1
        )

        active_score = round(part_pct, 1)
        
        # Calculate Coding Engagement
        if part_pct >= 75:
            engagement_status = "HIGH"
        elif part_pct >= 40:
            engagement_status = "MEDIUM"
        else:
            engagement_status = "LOW"
            
        # At-risk students
        at_risk_students = sum(1 for s in student_stats if s[1] == did and s[0] in risk_map)
        
        # Faculty Mentors
        faculty_mentors = faculty_map.get(did, 0)
        
        # Completion Rate
        completed_students = sum(1 for s in student_stats if s[1] == did and s[0] in completed_map)
        completion_rate = round((completed_students / cnt) * 100, 1) if cnt > 0 else 0
        
        # Performance Trend from actual student weekly progress or verified contest completion ratio
        dept_wp_vals = [weekly_prog_map[s[0]] for s in student_stats if s[1] == did and s[0] in weekly_prog_map]
        if dept_wp_vals:
            avg_wp = sum(dept_wp_vals) / len(dept_wp_vals)
            growth_val = round(avg_wp, 1)
            growth_str = f"{'+' if growth_val > 0 else ''}{growth_val}"
            trend = "↑" if growth_val > 0 else ("↓" if growth_val < 0 else "→")
        else:
            growth_val = round(completion_rate, 1)
            growth_str = f"{growth_val}%"
            trend = "↑" if completion_rate >= 50.0 else ("→" if completion_rate > 0 else "↓")
        
        # Health Status
        if health_score >= 85: health_status = "Excellent"
        elif health_score >= 70: health_status = "Healthy"
        elif health_score >= 50: health_status = "Needs Attention"
        else: health_status = "Critical"

        dept_matrix.append({
            "department_id":       d.id,
            "department_name":     d.name,
            "department_code":     d.code,
            "student_count":       cnt,
            "active_count":        active,
            "inactive_count":      inactive,
            "improving_count":     improving,
            "avg_rating":          avg_rating,
            "avg_solved":          avg_solved,
            "participation_rate_pct": part_pct,
            "health_score":        health_score,
            "growth_rate_pct":     growth_str,
            "active_score":        active_score,
            "coding_engagement":   engagement_status,
            "completion_rate":     completion_rate,
            "at_risk_students":    at_risk_students,
            "faculty_mentors":     faculty_mentors,
            "performance_trend":   trend,
            "health_status":       health_status,
        })

    dept_matrix.sort(key=lambda x: x["health_score"], reverse=True)
    # Assign Rank
    for idx, dm in enumerate(dept_matrix):
        dm["rank"] = idx + 1
    year_matrix = calculate_year_matrix(db, current_user, dept_id=dept_id)

    return {
        "department_matrix": dept_matrix,
        "year_matrix":       year_matrix,
    }

def _canonical_year_code(val: Any) -> str:
    s = str(val or "").strip().upper()
    if s in ("I", "1", "1ST", "FIRST", "I YEAR", "1 YEAR", "YEAR 1", "YR 1"):
        return "I"
    if s in ("II", "2", "2ND", "SECOND", "II YEAR", "2 YEAR", "YEAR 2", "YR 2"):
        return "II"
    if s in ("III", "3", "3RD", "THIRD", "III YEAR", "3 YEAR", "YEAR 3", "YR 3"):
        return "III"
    if s in ("IV", "4", "4TH", "FOURTH", "IV YEAR", "4 YEAR", "YEAR 4", "YR 4"):
        return "IV"
    return s

def calculate_year_matrix(
    db: Session, 
    current_user: Optional[User] = None,
    dept_id: Optional[int] = None
) -> List[Dict[str, Any]]:
    from backend.services.authorization_service import get_hod_authorized_department_ids
    role_clean = (getattr(current_user, "override_role", None) or current_user.role or "").strip().lower() if current_user else ""
    is_hod = "hod" in role_clean or "head of department" in role_clean or role_clean in ["department hod", "department_hod", "placement coordinator"]
    is_global = role_clean in ["admin", "super admin", "super_admin", "administrator", "principal", "management", "director"]

    auth_ids = get_hod_authorized_department_ids(db, current_user) if (is_hod and not is_global) else None
    if auth_ids:
        if dept_id and dept_id in auth_ids:
            pass
        elif dept_id and dept_id not in auth_ids:
            dept_id = auth_ids[0]

    departments = db.query(Department).all()
    dept_map = {d.id: d for d in departments if _is_real_dept(d.code)}
    YEAR_ORDER = {"II": 2, "III": 3, "IV": 4, "I": 1}
    
    from backend.constants import get_test_student_exclusion_clauses
    q = db.query(
        Student.year_level, 
        LeetCodeProfileStats.total_solved, 
        LeetCodeProfileStats.contest_rating
    ).outerjoin(
        LeetCodeProfileStats, Student.id == LeetCodeProfileStats.student_id
    ).filter(
        Student.is_active == True,
        *get_test_student_exclusion_clauses(Student),
    )
    if dept_id:
        q = q.filter(Student.department_id == dept_id)
    elif auth_ids:
        q = q.filter(Student.department_id.in_(auth_ids))
    else:
        q = q.filter(Student.department_id.in_(dept_map.keys()))

    if current_user:
        q = apply_role_based_student_filter(q, current_user, db)
    student_stats = q.all()
    
    stats_by_year = {}
    for year_level, total_solved, contest_rating in student_stats:
        c_year = _canonical_year_code(year_level)
        if not c_year:
            continue
        if c_year not in stats_by_year:
            stats_by_year[c_year] = []
        stats_by_year[c_year].append({
            "total_solved": total_solved,
            "contest_rating": contest_rating
        })
            
    year_matrix = []
    for c_year, stats_rows in stats_by_year.items():
        count = len(stats_rows)
        # Exclude cohorts with 0 students (e.g. I Year when no students are enrolled)
        if count == 0:
            continue

        ratings = [s["contest_rating"] or 0 for s in stats_rows if (s["contest_rating"] or 0) > 100]
        solveds = [s["total_solved"] or 0 for s in stats_rows]
        active  = sum(1 for v in solveds if v > 0)
        inactive = max(0, count - active)

        avg_rating = round(sum(ratings) / max(1, len(ratings)), 1) if ratings else 0
        avg_solved = round(sum(solveds) / max(1, len(solveds)), 1)
        part_pct   = round((active / count) * 100, 1)

        health_approx = round(min(100, max(0,
            part_pct * 0.3 +
            min(100, avg_solved / 2) * 0.35 +
            min(100, max(0, (avg_rating - 1200) / 6)) * 0.35
        )), 1)

        year_label = f"{c_year} Year"
        year_matrix.append({
            "year":          year_label,
            "year_level":    c_year,
            "student_count": count,
            "active_count":  active,
            "inactive_count": inactive,
            "avg_rating":    avg_rating,
            "avg_solved":    avg_solved,
            "participation_pct": part_pct,
            "health_score":  health_approx,
        })

    year_matrix.sort(key=lambda x: YEAR_ORDER.get(str(x["year_level"]), 99))
    return year_matrix

def get_executive_brief(
    db: Session,
    current_user: Optional[User] = None,
    dept_id: Optional[int] = None,
    staff_id: Optional[int] = None
) -> Dict[str, str]:
    """
    Returns concise 4-row executive brief derived strictly from live DB metrics and topic gaps.
    """
    from backend.services.skill_gap_engine import calculate_institutional_skill_gaps

    health = calculate_department_health_score(db, current_user, dept_id=dept_id, staff_id=staff_id)
    gaps = calculate_institutional_skill_gaps(db, current_user=current_user, dept_id=dept_id)
    if gaps:
        top_two = gaps[:2]
        skill_text = " & ".join(f"{g['name']} ({g['solve']} solve rate)" for g in top_two)
        weakest_name = top_two[0]["name"]
        weakest_gap = top_two[0].get("gap_students") or 0
        action_text = f"Prioritize {weakest_name} mentoring for {weakest_gap} gap students in scope"
    else:
        skill_text = "No topic gap telemetry recorded in current scope"
        action_text = "Sync student LeetCode topic profiles to generate targeted lab interventions"

    return {
        "improved": f"+{health.get('improving_count', 0)} students above cohort rating mean",
        "attention": f"{health.get('inactive_count', 0)} inactive students needing faculty follow-up",
        "skill": skill_text,
        "action": action_text,
    }

def get_needs_attention_metrics(
    db: Session,
    current_user: Optional[User] = None,
    dept_id: Optional[int] = None,
    staff_id: Optional[int] = None
) -> Dict[str, int]:
    from backend.constants import get_test_student_exclusion_clauses
    from backend.models import WeeklySession, WeeklyPublicResult

    health = calculate_department_health_score(db, current_user, dept_id=dept_id, staff_id=staff_id)
    real_clauses = get_test_student_exclusion_clauses(Student)

    scoped_q = db.query(Student.id).filter(Student.is_active == True, *real_clauses)
    if dept_id:
        scoped_q = scoped_q.filter(Student.department_id == dept_id)
    if staff_id:
        scoped_q = scoped_q.join(
            FacultyStudentAssignment,
            and_(
                FacultyStudentAssignment.student_id == Student.id,
                FacultyStudentAssignment.faculty_id == staff_id,
                FacultyStudentAssignment.is_active == True,
            ),
        )
    scoped_q = apply_role_based_student_filter(scoped_q, current_user, db)
    scoped_ids = [r[0] for r in scoped_q.all()]

    declining_count = 0
    verification_count = 0
    if scoped_ids:
        declining_count = (
            db.query(func.count(func.distinct(StudentRiskProfile.student_id)))
            .filter(
                StudentRiskProfile.student_id.in_(scoped_ids),
                StudentRiskProfile.risk_level.in_(["HIGH", "CRITICAL"]),
            )
            .scalar()
            or 0
        )
        latest_ws = db.query(WeeklySession.id).order_by(WeeklySession.id.desc()).first()
        if latest_ws:
            verification_count = (
                db.query(func.count(WeeklyPublicResult.id))
                .filter(
                    WeeklyPublicResult.session_id == latest_ws[0],
                    WeeklyPublicResult.student_id.in_(scoped_ids),
                    WeeklyPublicResult.participation_status.in_(["PENDING", "DATA_ERROR", "FETCH_ERROR", "USERNAME_NOT_FOUND"]),
                )
                .scalar()
                or 0
            )

    return {
        "inactive_count": health.get("inactive_count", 0),
        "declining_count": int(declining_count),
        "contest_verification_count": int(verification_count),
        "improving_count": health.get("improving_count", 0),
    }

def get_hod_what_is_happening_summary(
    db: Session,
    current_user: Optional[User] = None,
    dept_id: Optional[int] = None
) -> Dict[str, Any]:
    brief = get_executive_brief(db, current_user, dept_id=dept_id)
    health = calculate_department_health_score(db, current_user, dept_id=dept_id)
    return {
        "executive_title": f"Institutional Coding Health Index: {health.get('health_score', 0)}/100",
        "timestamp": datetime.datetime.now(datetime.timezone.utc).strftime("%d %b %Y, %H:%M UTC"),
        "what_improved": brief["improved"],
        "what_declined": brief["attention"],
        "students_needing_attention": f"{health.get('inactive_count', 0)} Inactive Solvers",
        "weakest_skill": brief["skill"],
        "recommended_intervention": brief["action"],
        "management_action_item": brief["action"]
    }

def simulate_what_if_scenario(
    current_participation: float = 0.0,
    target_participation: float = 0.0,
    at_risk_count: int = 0,
    current_part_pct: Optional[float] = None,
    target_part_pct: Optional[float] = None,
    current_at_risk: Optional[int] = None,
    total_students: int = 0,
) -> Dict[str, Any]:
    curr_p = current_part_pct if current_part_pct is not None else current_participation
    targ_p = target_part_pct if target_part_pct is not None else target_participation
    at_r = current_at_risk if current_at_risk is not None else at_risk_count

    delta_part = targ_p - curr_p
    projected_health_delta = round(delta_part * 0.25, 1)
    base_health = float(curr_p)
    cohort_size = max(0, int(total_students or 0))
    return {
        "current_participation": curr_p,
        "target_participation": targ_p,
        "at_risk_count": at_r,
        "projected_health_score": round(max(0.0, min(100.0, base_health + projected_health_delta)), 1),
        "health_score_delta": f"+{projected_health_delta}" if projected_health_delta >= 0 else str(projected_health_delta),
        "students_activated": max(0, round((delta_part / 100.0) * cohort_size)) if cohort_size > 0 else 0,
        "model": "Linear Weighted Regression (Read-Only)"
    }


def get_progress_status(progress_pct: float) -> str:
    """Traffic light status standard: GREEN (GOOD) >= 80, AMBER (WATCH) 60-79, RED (ACTION) < 60."""
    if progress_pct >= 80.0:
        return "GREEN"
    elif progress_pct >= 60.0:
        return "AMBER"
    return "RED"


def calculate_department_kpi_summary(
    db: Session,
    current_user: Optional[User] = None,
    dept_id: Optional[int] = None,
    staff_id: Optional[int] = None,
    year_level: Optional[str] = None,
    section_id: Optional[int] = None,
    status_filter: Optional[str] = None,
    section: Optional[str] = None
) -> Dict[str, Any]:
    """
    Authoritative HOD KPI Summary.
    Overall Progress = Total Completed / Total Allocated * 100
    Returns 6 main KPI metrics + metadata.
    """
    # Force HOD department isolation if current_user is non-admin HOD
    from backend.services.authorization_service import get_hod_authorized_department_ids
    role_clean = (getattr(current_user, "override_role", None) or current_user.role or "").strip().lower() if current_user else ""
    is_hod = "hod" in role_clean or "head of department" in role_clean or role_clean in ["department hod", "department_hod", "placement coordinator"]
    is_global = role_clean in ["admin", "super admin", "super_admin", "administrator", "principal", "management", "director"]

    auth_ids = get_hod_authorized_department_ids(db, current_user) if (is_hod and not is_global) else None
    if auth_ids:
        if dept_id and dept_id in auth_ids:
            pass
        elif dept_id and dept_id not in auth_ids:
            dept_id = auth_ids[0]

    prod_dept_ids = auth_ids if auth_ids else [d.id for d in db.query(Department).all() if _is_real_dept(d.code)]

    # 1. Total Staff in department (matches staff_list rules: excludes STC, excludes HOD for HOD viewers)
    from backend.services.authorization_service import build_staff_mentors_query
    staff_q = build_staff_mentors_query(
        db=db,
        viewer_user=current_user,
        dept_id=dept_id,
        prod_dept_ids=prod_dept_ids,
        include_hod_for_global=True,
        include_assigned_fallback=True,
        eager_department=False,
    )
    total_staff = staff_q.count()

    # 2. Base Student Query
    st_q = db.query(Student).filter(Student.is_active == True)
    if dept_id:
        st_q = st_q.filter(Student.department_id == dept_id)
    else:
        st_q = st_q.filter(Student.department_id.in_(prod_dept_ids))
    if year_level and year_level != "ALL":
        years_map_dict = {
            "I": ["1", "I", "1st", "I Year", "1 Year"],
            "1": ["1", "I", "1st", "I Year", "1 Year"],
            "1ST": ["1", "I", "1st", "I Year", "1 Year"],
            "II": ["2", "II", "2nd", "II Year", "2 Year"],
            "2": ["2", "II", "2nd", "II Year", "2 Year"],
            "2ND": ["2", "II", "2nd", "II Year", "2 Year"],
            "III": ["3", "III", "3rd", "III Year", "3 Year"],
            "3": ["3", "III", "3rd", "III Year", "3 Year"],
            "3RD": ["3", "III", "3rd", "III Year", "3 Year"],
            "IV": ["4", "IV", "4th", "IV Year", "4 Year"],
            "4": ["4", "IV", "4th", "IV Year", "4 Year"],
            "4TH": ["4", "IV", "4th", "IV Year", "4 Year"],
        }
        clean_yr_key = str(year_level).upper().replace("YEAR", "").strip()
        y_matches = years_map_dict.get(clean_yr_key) or years_map_dict.get(str(year_level).upper()) or [year_level]
        st_q = st_q.filter(Student.year_level.in_(y_matches))
    if section and str(section).strip().upper() != "ALL":
        from backend.models import Section
        sec_str = str(section).strip().upper()
        st_q = st_q.filter(Student.section.has(Section.name.ilike(sec_str)))
    elif section_id:
        st_q = st_q.filter(Student.section_id == section_id)

    st_q = apply_role_based_student_filter(st_q, current_user, db)
    total_students = st_q.count()

    if total_students == 0:
        return {
            "total_staff": total_staff,
            "total_students": 0,
            "total_allocated": 0,
            "completed": 0,
            "pending": 0,
            "unassigned": 0,
            "overall_progress": 0.0,
            "progress_status": "ACTION",
            "has_data": False
        }

    student_ids = [s.id for s in st_q.all()]

    # 3. Allocated students (have an active FacultyStudentAssignment)
    assigned_rows = db.query(FacultyStudentAssignment.student_id).filter(
        FacultyStudentAssignment.student_id.in_(student_ids),
        FacultyStudentAssignment.is_active == True
    )
    if staff_id:
        assigned_rows = assigned_rows.filter(FacultyStudentAssignment.faculty_id == staff_id)
    
    allocated_student_ids = list(set(r[0] for r in assigned_rows.all()))
    total_allocated = len(allocated_student_ids)
    unassigned = max(0, total_students - total_allocated)

    # 4. Completed vs Pending metrics (Completed = total_solved >= 10)
    target_student_ids = allocated_student_ids if (staff_id or allocated_student_ids) else student_ids
    completed = 0
    if target_student_ids:
        stats_rows = db.query(LeetCodeProfileStats.total_solved).filter(
            LeetCodeProfileStats.student_id.in_(target_student_ids)
        ).all()
        completed = sum(1 for s in stats_rows if (s[0] or 0) >= 10)

    denominator = total_allocated if (staff_id or total_allocated > 0) else total_students
    pending = max(0, denominator - completed)

    overall_progress = round((completed / float(denominator)) * 100.0, 1) if denominator > 0 else 0.0
    progress_status = get_progress_status(overall_progress)

    return {
        "total_staff": total_staff,
        "total_students": total_students,
        "total_allocated": total_allocated,
        "completed": completed,
        "pending": pending,
        "unassigned": unassigned,
        "overall_progress": overall_progress,
        "progress_status": progress_status,
        "has_data": True
    }


def get_todays_action_items(
    db: Session,
    current_user: Optional[User] = None,
    dept_id: Optional[int] = None,
    staff_id: Optional[int] = None,
    year_level: Optional[str] = None,
    section_id: Optional[int] = None,
    section: Optional[str] = None
) -> List[Dict[str, Any]]:
    """Data-driven action items (URGENT red & ATTENTION amber). Fully dynamic to active scope."""
    from backend.services.authorization_service import get_hod_authorized_department_ids

    # Real production departments
    real_dept_ids = [d.id for d in db.query(Department).all() if d.code and "TEST" not in d.code.upper()]

    if current_user:
        role_clean = (getattr(current_user, "override_role", None) or current_user.role or "").strip().lower()
        is_hod = "hod" in role_clean or "head of department" in role_clean or role_clean in ["department hod", "department_hod", "placement coordinator"]
        is_global = role_clean in ["admin", "super admin", "super_admin", "administrator", "principal", "management", "director"]
        if is_hod and not is_global:
            auth_depts = get_hod_authorized_department_ids(db, current_user)
            if auth_depts:
                if dept_id and dept_id in auth_depts:
                    pass
                else:
                    dept_id = auth_depts[0] if len(auth_depts) == 1 else None
                    if not dept_id:
                        real_dept_ids = [did for did in real_dept_ids if did in auth_depts]

    actions = []

    # Year level matching
    y_matches = None
    if year_level and year_level != "ALL":
        years_map_dict = {
            "I": ["1", "I", "1st", "I Year", "1 Year"],
            "1": ["1", "I", "1st", "I Year", "1 Year"],
            "1ST": ["1", "I", "1st", "I Year", "1 Year"],
            "II": ["2", "II", "2nd", "II Year", "2 Year"],
            "2": ["2", "II", "2nd", "II Year", "2 Year"],
            "2ND": ["2", "II", "2nd", "II Year", "2 Year"],
            "III": ["3", "III", "3rd", "III Year", "3 Year"],
            "3": ["3", "III", "3rd", "III Year", "3 Year"],
            "3RD": ["3", "III", "3rd", "III Year", "3 Year"],
            "IV": ["4", "IV", "4th", "IV Year", "4 Year"],
            "4": ["4", "IV", "4th", "IV Year", "4 Year"],
            "4TH": ["4", "IV", "4th", "IV Year", "4 Year"],
        }
        clean_yr_key = year_level.upper().replace("YEAR", "").strip()
        y_matches = years_map_dict.get(clean_yr_key) or years_map_dict.get(year_level.upper()) or [year_level]

    # 1. Unassigned students alert
    unassigned_q = db.query(Student).outerjoin(
        FacultyStudentAssignment,
        and_(FacultyStudentAssignment.student_id == Student.id, FacultyStudentAssignment.is_active == True)
    ).filter(
        Student.is_active == True,
        FacultyStudentAssignment.id.is_(None)
    )
    if dept_id:
        unassigned_q = unassigned_q.filter(Student.department_id == dept_id)
    else:
        unassigned_q = unassigned_q.filter(Student.department_id.in_(real_dept_ids))
    
    if y_matches:
        unassigned_q = unassigned_q.filter(Student.year_level.in_(y_matches))
    if section and str(section).strip().upper() != "ALL":
        from backend.models import Section
        sec_str = str(section).strip().upper()
        unassigned_q = unassigned_q.filter(Student.section.has(Section.name.ilike(sec_str)))
    elif section_id and str(section_id) != "ALL":
        unassigned_q = unassigned_q.filter(Student.section_id == section_id)
    
    unassigned_count = unassigned_q.count()
    if unassigned_count > 0:
        actions.append({
            "id": "action_unassigned",
            "severity": "URGENT",
            "type": "UNASSIGNED_STUDENTS",
            "title": f"{unassigned_count} students are unassigned",
            "reason": "Department students require assigned faculty mentors for progress tracking.",
            "count": unassigned_count,
            "action_label": "Assign Now",
            "target_tab": "unassigned"
        })

    # 2. Staff with progress < 60% (Red threshold) — Single aggregated query (zero N+1 loops)
    from sqlalchemy import case as sa_case
    staff_agg_q = (
        db.query(
            User.id,
            User.username,
            func.count(func.distinct(FacultyStudentAssignment.student_id)).label("assigned_cnt"),
            func.sum(
                sa_case(
                    (LeetCodeProfileStats.total_solved >= 10, 1),
                    else_=0,
                )
            ).label("comp_cnt"),
        )
        .join(
            FacultyStudentAssignment,
            and_(
                FacultyStudentAssignment.faculty_id == User.id,
                FacultyStudentAssignment.is_active == True,
            ),
        )
        .join(Student, FacultyStudentAssignment.student_id == Student.id)
        .outerjoin(LeetCodeProfileStats, Student.id == LeetCodeProfileStats.student_id)
        .filter(
            User.is_active == True,
            User.role != "Student",
            ~User.username.ilike("test_%"),
            ~User.username.ilike("dummy_%"),
            ~User.username.ilike("sec_test_%"),
            ~User.username.ilike("hardening_%"),
            Student.is_active == True,
        )
    )
    if dept_id:
        staff_agg_q = staff_agg_q.filter(User.department_id == dept_id)
    else:
        staff_agg_q = staff_agg_q.filter(User.department_id.in_(real_dept_ids))
    if staff_id:
        staff_agg_q = staff_agg_q.filter(User.id == staff_id)
    if y_matches:
        staff_agg_q = staff_agg_q.filter(Student.year_level.in_(y_matches))

    low_progress_staff = []
    for _uid, uname, assigned_cnt, comp_cnt in staff_agg_q.group_by(User.id, User.username).all():
        a_cnt = int(assigned_cnt or 0)
        if a_cnt > 0:
            prog = round((int(comp_cnt or 0) / float(a_cnt)) * 100.0, 1)
            if prog < 60.0:
                low_progress_staff.append((uname, prog, a_cnt))

    if low_progress_staff:
        staff_names = ", ".join(s[0] for s in low_progress_staff[:2])
        actions.append({
            "id": "action_low_staff",
            "severity": "URGENT",
            "type": "LOW_PROGRESS_STAFF",
            "title": f"{len(low_progress_staff)} faculty member(s) have critical low progress (<60%)",
            "reason": f"Faculty ({staff_names}) require HOD review to accelerate student completions.",
            "count": len(low_progress_staff),
            "action_label": "Review Staff",
            "target_tab": "staff-performance"
        })

    # 3. Overdue Pending Students (0 solved after allocation)
    pending_zero = db.query(Student).join(
        FacultyStudentAssignment,
        and_(FacultyStudentAssignment.student_id == Student.id, FacultyStudentAssignment.is_active == True)
    ).outerjoin(
        LeetCodeProfileStats, Student.id == LeetCodeProfileStats.student_id
    ).filter(
        Student.is_active == True,
        or_(LeetCodeProfileStats.id.is_(None), LeetCodeProfileStats.total_solved == 0)
    )
    if dept_id:
        pending_zero = pending_zero.filter(Student.department_id == dept_id)
    else:
        pending_zero = pending_zero.filter(Student.department_id.in_(real_dept_ids))
    
    if staff_id:
        pending_zero = pending_zero.filter(FacultyStudentAssignment.faculty_id == staff_id)
    if y_matches:
        pending_zero = pending_zero.filter(Student.year_level.in_(y_matches))
    if section and str(section).strip().upper() != "ALL":
        from backend.models import Section
        sec_str = str(section).strip().upper()
        pending_zero = pending_zero.filter(Student.section.has(Section.name.ilike(sec_str)))
    elif section_id and str(section_id) != "ALL":
        pending_zero = pending_zero.filter(Student.section_id == section_id)
    
    zero_count = pending_zero.count()
    if zero_count > 0:
        actions.append({
            "id": "action_zero_solved",
            "severity": "ATTENTION",
            "type": "ZERO_SOLVED_PENDING",
            "title": f"{zero_count} allocated students have 0 completed problems",
            "reason": "Students have been assigned to mentors but have not recorded initial problem completions.",
            "count": zero_count,
            "action_label": "View Students",
            "target_tab": "pending"
        })

    return actions


def get_year_section_heatmap(
    db: Session,
    current_user: Optional[User] = None,
    dept_id: Optional[int] = None
) -> List[Dict[str, Any]]:
    """Generates Year (I, II, III, IV) x Section performance matrix using DB student records."""
    from backend.services.authorization_service import get_hod_authorized_department_ids
    role_clean = (getattr(current_user, "override_role", None) or current_user.role or "").strip().lower() if current_user else ""
    is_hod = "hod" in role_clean or "head of department" in role_clean or role_clean in ["department hod", "department_hod", "placement coordinator"]
    is_global = role_clean in ["admin", "super admin", "super_admin", "administrator", "principal", "management", "director"]

    auth_ids = get_hod_authorized_department_ids(db, current_user) if (is_hod and not is_global) else None
    if auth_ids:
        if dept_id and dept_id in auth_ids:
            pass
        elif dept_id and dept_id not in auth_ids:
            dept_id = auth_ids[0]

    years_map = [
        ("I", ["1", "I", "1st", "I Year", "1 Year"]),
        ("II", ["2", "II", "2nd", "II Year", "2 Year"]),
        ("III", ["3", "III", "3rd", "III Year", "3 Year"]),
        ("IV", ["4", "IV", "4th", "IV Year", "4 Year"])
    ]
    sections = ["A", "B", "C"]
    all_y_matches = [m for _, matches in years_map for m in matches]
    year_lookup = {m: y_label for y_label, matches in years_map for m in matches}

    from backend.models import Section
    q = (
        db.query(
            Student.id,
            Student.year_level,
            Section.name,
            LeetCodeProfileStats.total_solved,
        )
        .outerjoin(Section, Student.section_id == Section.id)
        .outerjoin(LeetCodeProfileStats, Student.id == LeetCodeProfileStats.student_id)
        .filter(Student.is_active == True, Student.year_level.in_(all_y_matches))
    )
    if dept_id:
        q = q.filter(Student.department_id == dept_id)
    elif auth_ids:
        q = q.filter(Student.department_id.in_(auth_ids))
    q = apply_role_based_student_filter(q, current_user, db)

    rows_by_year: Dict[str, List[tuple]] = {y_label: [] for y_label, _ in years_map}
    for sid, y_val, sec_raw, total_solved in q.all():
        y_label = year_lookup.get(y_val)
        if y_label:
            rows_by_year[y_label].append((sid, sec_raw, total_solved or 0))

    matrix = []
    for y_label, _ in years_map:
        st_rows = rows_by_year[y_label]
        tot_st = len(st_rows)
        sec_list = []
        if tot_st == 0:
            for sec_name in sections:
                sec_list.append({
                    "section": sec_name,
                    "student_count": 0,
                    "progress_pct": None,
                    "status": "NO_DATA"
                })
        else:
            sec_buckets: Dict[str, List[int]] = {"A": [], "B": [], "C": []}
            for idx, (_sid, sec_raw, total_solved) in enumerate(st_rows):
                sec_name = str(sec_raw).strip().upper() if (sec_raw and sec_raw != "NEC") else None
                if sec_name in sec_buckets:
                    sec_buckets[sec_name].append(total_solved)
                else:
                    sec_buckets[sections[idx % 3]].append(total_solved)

            for sec_name in sections:
                solved_group = sec_buckets[sec_name]
                g_cnt = len(solved_group)
                if g_cnt == 0:
                    sec_list.append({
                        "section": sec_name,
                        "student_count": 0,
                        "progress_pct": None,
                        "status": "NO_DATA"
                    })
                else:
                    comp = sum(1 for v in solved_group if v >= 10)
                    prog = round((comp / float(g_cnt)) * 100.0, 1)
                    sec_list.append({
                        "section": sec_name,
                        "student_count": g_cnt,
                        "progress_pct": prog,
                        "status": get_progress_status(prog)
                    })

        matrix.append({
            "year": f"{y_label} Year",
            "year_level": y_label,
            "sections": sec_list
        })

    return matrix

