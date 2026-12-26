# Trigger uvicorn reload
import datetime
import re
from typing import Dict, Any, List, Optional
from sqlalchemy.orm import Session
from backend.models import (
    WeeklySession, WeeklyPublicResult, WeeklyVirtualResult,
    Student, User
)
from backend.logger import logger
from backend.time_utils import ensure_utc, now_ist, format_ist_datetime, format_ist

def derive_contest_datetime(name: Optional[str]) -> Optional[datetime.datetime]:
    """
    Derives canonical start timestamp for a LeetCode contest given its title.
    Weekly Contest 525 = 2026-10-25 08:00 UTC (Sundays, every 7 days)
    Biweekly Contest 171 = 2025-12-06 14:30 UTC (Saturdays, every 14 days)
    """
    if not name:
        return None
    m = re.search(r'\d+', name)
    if not m:
        return None
    num = int(m.group(0))
    lower = name.lower()
    if 'biweekly' in lower:
        return datetime.datetime(2025, 12, 6, 14, 30) + datetime.timedelta(days=14 * (num - 171))
    elif 'weekly' in lower:
        return datetime.datetime(2026, 10, 25, 2, 30) + datetime.timedelta(weeks=(num - 525))
    return None

def get_contest_sort_timestamp(h: Any) -> float:
    """
    Returns an authentic chronological timestamp for sorting contest history records.
    Prioritizes official contest_start_time, then derived datetime from contest number, then created_at.
    """
    st_time = getattr(h, "contest_start_time", None)
    if st_time and isinstance(st_time, datetime.datetime):
        return st_time.timestamp()
    dt = derive_contest_datetime(getattr(h, "contest_name", ""))
    if dt:
        return dt.timestamp()
    cr_at = getattr(h, "created_at", None)
    if cr_at and isinstance(cr_at, datetime.datetime):
        return cr_at.timestamp()
    return 0.0

VALID_PARTICIPATION_STATUSES = {
    "PUBLIC", "VIRTUAL", "NOT_ATTENDED", "NOT_VERIFIED",
    "SOURCE_UNAVAILABLE", "AUTH_REQUIRED", "USERNAME_NOT_FOUND",
    "FETCH_FAILED", "FETCH_ERROR", "DATA_MISMATCH", "CONFLICT",
    "PENDING"  # legacy compat
}


def normalize_participation_status(raw_status: Optional[str], fetch_status: Optional[str] = None) -> str:
    """
    Normalizes any raw/legacy participation status to the canonical state model.

    EVIDENCE-FIRST PRINCIPLE:
    - NO EVIDENCE = NO VERIFIED RESULT.
    - UNKNOWN/PENDING states become NOT_VERIFIED, never NOT_ATTENDED.
    - NOT_ATTENDED is ONLY returned when evidence explicitly confirms absence.
    - Fetch failures become FETCH_FAILED, never NOT_ATTENDED.
    """
    # 1. Fetch-level failures take priority — these are infrastructure issues, not evidence
    if fetch_status in ("USERNAME_NOT_FOUND", "INVALID_USERNAME"):
        return "USERNAME_NOT_FOUND"
    if fetch_status in ("AUTH_REQUIRED", "BLOCKED"):
        return "AUTH_REQUIRED"
    if fetch_status in ("SOURCE_UNAVAILABLE", "NETWORK_ERROR", "TIMEOUT"):
        return "SOURCE_UNAVAILABLE"
    if fetch_status in ("FETCH_ERROR", "FETCH_FAILED", "SERVER_ERROR"):
        return "FETCH_FAILED"

    # 2. Normalize raw status string
    st = raw_status.strip().upper() if raw_status else ""

    # 3. Confirmed attendance states (backed by evidence)
    if st in ("PUBLIC", "PUBLIC_ATTENDED", "ATTENDED", "OFFICIAL", "ACTUAL", "ATTENDED_ZERO", "ATTENDED_SOLVED", "PUBLIC_LIVE", "PUBLIC_LIVE_VERIFIED", "PUBLIC_ATTENDED_ZERO", "PUBLIC_ATTENDED_SOLVED"):
        return "PUBLIC"
    if st in ("VIRTUAL", "VIRTUAL_ATTENDED", "VIRTUAL_PRACTICE", "VIRTUAL_PRACTICE_VERIFIED"):
        return "VIRTUAL"

    # 4. Confirmed absence (only when evidence explicitly proves no participation)
    if st in ("NOT_ATTENDED", "PUBLIC_NOT_ATTENDED", "ABSENT"):
        return "NOT_ATTENDED"

    # 5. Identity issues
    if st in ("USERNAME_NOT_FOUND", "INVALID_USERNAME"):
        return "USERNAME_NOT_FOUND"

    # 6. Fetch/data failures — NEVER convert these to NOT_ATTENDED
    if st in ("FETCH_ERROR", "FETCH_FAILED", "DATA_ERROR"):
        return "FETCH_FAILED"
    if st in ("DATA_MISMATCH",):
        return "DATA_MISMATCH"
    if st in ("CONFLICT",):
        return "CONFLICT"

    # 7. EVIDENCE-FIRST: Insufficient evidence states → NOT_VERIFIED
    #    NEVER silently convert missing evidence into confirmed absence.
    if st in ("UNKNOWN", "PENDING", "INITIALIZING", "DATA_PENDING",
              "NOT_VERIFIED", "UNVERIFIED", ""):
        return "NOT_VERIFIED"

    # 8. Any unrecognized state → NOT_VERIFIED (safe default)
    return "NOT_VERIFIED"


def invalidate_canonical_cache(session_id: Optional[int] = None):
    """Invalidates the in-memory cache for a specific session or globally."""
    from backend.cache import cache
    cache.invalidate_tag("contests")
    try:
        from backend.routes.weekly_contests import _CONTEST_RAM_CACHE
        _CONTEST_RAM_CACHE.clear()
    except Exception:
        pass


def normalize_year_param(year: Optional[str]) -> str:
    """
    Normalizes any year filter parameter string (e.g., '3', 'Year III', '3rd', '2024–2028', 'III')
    to standard canonical roman numerals ('I', 'II', 'III', 'IV', or 'ALL').
    """
    if not year or not isinstance(year, str):
        return "ALL"
    y = year.strip().upper()
    if y in ("ALL", "ALL ACADEMIC YEARS", "ALL YEARS", "", "NONE", "NULL", "*"):
        return "ALL"
    if y in ("3", "III", "3RD", "3RD YEAR", "THIRD YEAR", "THIRD", "YEAR 3", "YEAR III", "III YEAR", "2024–2028", "2024-2028", "2024", "3 YEAR"):
        return "III"
    if y in ("2", "II", "2ND", "2ND YEAR", "SECOND YEAR", "SECOND", "YEAR 2", "YEAR II", "II YEAR", "2025–2029", "2025-2029", "2025", "2 YEAR"):
        return "II"
    if y in ("4", "IV", "4TH", "4TH YEAR", "FOURTH YEAR", "FOURTH", "YEAR 4", "YEAR IV", "IV YEAR", "FINAL", "FINAL YEAR", "2023–2027", "2023-2027", "2023", "4 YEAR"):
        return "IV"
    if y in ("1", "I", "1ST", "1ST YEAR", "FIRST YEAR", "FIRST", "YEAR 1", "YEAR I", "I YEAR", "2026–2030", "2026-2030", "2026", "1 YEAR"):
        return "I"
    if y.startswith("YEAR ") or y.endswith(" YEAR"):
        clean_y = y.replace("YEAR", "").strip()
        return normalize_year_param(clean_y)
    if "3" in y or "III" in y:
        return "III"
    if "2" in y or "II" in y:
        return "II"
    if "4" in y or "IV" in y:
        return "IV"
    if "1" in y or "I" in y:
        return "I"
    return y


def normalize_dept_param(dept: Optional[str]) -> str:
    """
    Normalizes any department filter parameter string (e.g., 'CS', 'Cyber Security', 'CSE(CS)')
    to standard canonical department code ('CSE(CS)', 'CSE(IOT)', 'IT', 'AIDS', 'ECE', 'EEE', 'CSE', etc.).
    """
    if not dept or not isinstance(dept, str):
        return "ALL"
    d = dept.strip().upper()
    if d in ("ALL", "ALL DEPARTMENTS", "COLLEGE-WIDE", "", "NONE", "NULL", "*"):
        return "ALL"
    if d in ("CSE(CS)", "CS", "CYBER", "CYBER SECURITY", "CSE_CS", "CSE (CS)", "COMPUTER SCIENCE AND ENGINEERING (CYBER SECURITY)", "COMPUTER SCIENCE & ENGINEERING (CYBER SECURITY)"):
        return "CSE(CS)"
    if d in ("CSE(IOT)", "IOT", "INTERNET OF THINGS", "CSE_IOT", "CSE (IOT)", "COMPUTER SCIENCE AND ENGINEERING (IOT)", "COMPUTER SCIENCE & ENGINEERING (IOT)"):
        return "CSE(IOT)"
    if d in ("IT", "INFORMATION TECHNOLOGY"):
        return "IT"
    if d in ("AIDS", "AI&DS", "AI-DS", "AI DS", "ARTIFICIAL INTELLIGENCE", "AIDS DEPARTMENT"):
        return "AIDS"
    if d in ("ECE", "ELECTRONICS", "ELECTRONICS AND COMMUNICATION ENGINEERING", "ELECTRONICS & COMMUNICATION ENGINEERING", "ECE DEPARTMENT"):
        return "ECE"
    if d in ("EEE", "ELECTRICAL", "ELECTRICAL AND ELECTRONICS ENGINEERING", "ELECTRICAL & ELECTRONICS ENGINEERING", "EEE DEPARTMENT"):
        return "EEE"
    if d in ("MECH", "MECHANICAL", "MECHANICAL ENGINEERING"):
        return "MECH"
    if d in ("CIVIL", "CIVIL ENGINEERING"):
        return "CIVIL"
    if d in ("AGRI", "AGRICULTURE", "AGRICULTURAL ENGINEERING", "AGRI DEPARTMENT"):
        return "AGRI"
    if d in ("BME", "BIOMEDICAL", "BIOMEDICAL ENGINEERING"):
        return "BME"
    if d in ("CSE", "COMPUTER SCIENCE", "COMPUTER SCIENCE & ENGINEERING", "COMPUTER SCIENCE AND ENGINEERING"):
        return "CSE"
    return d


def build_canonical_contest_dataset(
    session_id: int,
    db: Session,
    dept: str = "ALL",
    year: str = "ALL",
    attendance: str = "ALL",
    current_user: Optional[User] = None
) -> Dict[str, Any]:
    dept = normalize_dept_param(dept)
    year = normalize_year_param(year)
    if not isinstance(attendance, str):
        attendance = "ALL"
    if not hasattr(current_user, "id"):
        current_user = None

    session_obj = db.query(WeeklySession).filter(WeeklySession.id == session_id).first()
    if not session_obj:
        session_obj = db.query(WeeklySession).order_by(WeeklySession.id.desc()).first()
    if not session_obj:
        raise ValueError(f"Contest Session ID {session_id} not found in database.")

    from backend.services.authorization_service import is_user_global_admin, resolve_canonical_cache_scope
    bind_id = id(db.get_bind()) if hasattr(db, "get_bind") else 0
    if not current_user:
        user_scope = f"{bind_id}:public"
    elif is_user_global_admin(current_user):
        user_scope = f"{bind_id}:global_admin"
    else:
        user_scope = f"{bind_id}:{resolve_canonical_cache_scope(db, current_user)}"
    base_cache_key = f"canonical_contest_v2_{session_obj.id}_ALL_ALL_ALL_{user_scope}"
    
    # Context-aware TTLs: 15s during live, 300s post-finalization
    ttl = 300 if session_obj.status == "FINALIZED" else 15
    
    from backend.cache import cache
    base_dataset = cache.get_or_compute(
        key=base_cache_key,
        compute_func=lambda: _build_canonical_contest_dataset_internal(
            int(getattr(session_obj, "id")), session_obj, db, "ALL", "ALL", "ALL", current_user
        ),
        ttl_seconds=ttl,
        tags=["contests"]
    )

    if dept == "ALL" and year == "ALL" and (attendance == "ALL" or attendance is None):
        return base_dataset

    return _filter_canonical_dataset_in_memory(base_dataset, dept, year, attendance)


def _aggregate_scoped_dept_year_stats(
    scope_rows: List[Dict[str, Any]],
    base_dept_stats: Optional[Dict[str, Any]] = None
) -> tuple[Dict[str, Dict[str, Any]], Dict[str, Dict[str, Any]]]:
    """Build exact departmentStats and yearStats dicts over a dept/year-scoped row slice."""
    dept_map: Dict[str, Dict[str, Any]] = {}
    if isinstance(base_dept_stats, dict):
        for k, v in base_dept_stats.items():
            dept_map[k] = {
                "name": (v.get("name") if isinstance(v, dict) else k) or k,
                "total": 0, "public": 0, "virtual": 0, "not_attended": 0,
                "pending": 0, "errors": 0, "q4": 0, "q3": 0, "q2": 0, "q1": 0
            }

    year_map: Dict[str, Dict[str, Any]] = {
        "I": {"label": "I Year", "total": 0, "public": 0, "virtual": 0, "not_attended": 0, "pending": 0, "errors": 0, "q4": 0, "q3": 0, "q2": 0, "q1": 0},
        "II": {"label": "II Year", "total": 0, "public": 0, "virtual": 0, "not_attended": 0, "pending": 0, "errors": 0, "q4": 0, "q3": 0, "q2": 0, "q1": 0},
        "III": {"label": "III Year", "total": 0, "public": 0, "virtual": 0, "not_attended": 0, "pending": 0, "errors": 0, "q4": 0, "q3": 0, "q2": 0, "q1": 0},
        "IV": {"label": "IV Year", "total": 0, "public": 0, "virtual": 0, "not_attended": 0, "pending": 0, "errors": 0, "q4": 0, "q3": 0, "q2": 0, "q1": 0},
    }

    for r in scope_rows:
        st = str(r.get("status") or r.get("participation_status") or "").upper()
        d_key = normalize_dept_param(str(r.get("dept") or "OTHER"))
        if d_key not in dept_map:
            dept_map[d_key] = {
                "name": d_key, "total": 0, "public": 0, "virtual": 0,
                "not_attended": 0, "pending": 0, "errors": 0, "q4": 0, "q3": 0, "q2": 0, "q1": 0
            }

        yr_key = normalize_year_param(str(r.get("year") or ""))
        targets = [dept_map[d_key]] + ([year_map[yr_key]] if yr_key in year_map else [])

        solved_raw = r.get("total_solved")
        try:
            solved_cnt = int(solved_raw) if solved_raw not in (None, "", "—") else 0
        except (ValueError, TypeError):
            solved_cnt = 0

        is_pub = st in ("PUBLIC", "PUBLIC_ATTENDED", "ATTENDED")
        is_virt = st in ("VIRTUAL", "VIRTUAL_ATTENDED")
        is_abs = st in ("NOT_ATTENDED", "PUBLIC_NOT_ATTENDED", "ABSENT")

        for bucket in targets:
            bucket["total"] += 1
            if is_pub:
                bucket["public"] += 1
            elif is_virt:
                bucket["virtual"] += 1
            elif is_abs:
                bucket["not_attended"] += 1
            else:
                bucket["errors"] += 1

            if (is_pub or is_virt) and solved_cnt > 0:
                if solved_cnt >= 4:
                    bucket["q4"] += 1
                elif solved_cnt == 3:
                    bucket["q3"] += 1
                elif solved_cnt == 2:
                    bucket["q2"] += 1
                elif solved_cnt == 1:
                    bucket["q1"] += 1

    for d in dept_map.values():
        d["participation_pct"] = round(((d["public"] + d["virtual"]) / d["total"] * 100), 2) if d["total"] > 0 else 0.0
    for y in year_map.values():
        y["participation_pct"] = round(((y["public"] + y["virtual"]) / y["total"] * 100), 2) if y["total"] > 0 else 0.0

    return dept_map, year_map


def _filter_canonical_dataset_in_memory(
    base_dataset: Dict[str, Any],
    dept: str,
    year: str,
    attendance: str
) -> Dict[str, Any]:
    rows = base_dataset.get("rows") or []
    
    if dept and dept != "ALL":
        d_upper = dept.upper()
        if d_upper in ("CSE(CS)", "CS", "CYBER", "CSE(CYBER SECURITY)"):
            rows = [r for r in rows if ("(CS)" in str(r.get("dept","")).upper() or "CYBER" in str(r.get("dept","")).upper() or str(r.get("dept","")).upper().endswith("CS") or str(r.get("dept","")) == "CSE(CS)")]
        elif d_upper in ("CSE(IOT)", "IOT"):
            rows = [r for r in rows if "IOT" in str(r.get("dept","")).upper()]
        elif d_upper in ("IT", "INFORMATION"):
            rows = [r for r in rows if ("IT" in str(r.get("dept","")).upper() or "INFO" in str(r.get("dept","")).upper())]
        else:
            rows = [r for r in rows if str(r.get("dept","")).upper() == d_upper]

    if year and year != "ALL":
        y_upper = normalize_year_param(year)
        if y_upper == "II":
            rows = [r for r in rows if str(r.get("year","")).upper() in ("2", "II", "2ND", "SECOND", "II YEAR", "2ND YEAR", "YEAR 2", "YEAR II")]
        elif y_upper == "III":
            rows = [r for r in rows if str(r.get("year","")).upper() in ("3", "III", "3RD", "THIRD", "III YEAR", "3RD YEAR", "YEAR 3", "YEAR III")]
        elif y_upper == "IV":
            rows = [r for r in rows if str(r.get("year","")).upper() in ("4", "IV", "4TH", "FOURTH", "IV YEAR", "4TH YEAR", "FINAL", "FINAL YEAR", "YEAR 4", "YEAR IV")]
        elif y_upper == "I":
            rows = [r for r in rows if str(r.get("year","")).upper() in ("1", "I", "1ST", "FIRST", "I YEAR", "1ST YEAR", "YEAR 1", "YEAR I")]
        else:
            rows = [r for r in rows if str(r.get("year","")).upper() == y_upper]
        
    scope_rows = list(rows)

    if attendance and attendance.upper() != "ALL":
        att_upper = attendance.upper().strip()
        if att_upper in ("PUBLIC", "PUBLIC_ATTENDED", "ATTENDED", "OFFICIAL"):
            rows = [r for r in rows if r.get("status") in ("PUBLIC", "PUBLIC_ATTENDED", "ATTENDED")]
        elif att_upper in ("VIRTUAL", "VIRTUAL_ATTENDED"):
            rows = [r for r in rows if r.get("status") in ("VIRTUAL", "VIRTUAL_ATTENDED")]
        elif att_upper in ("NOT_ATTENDED", "PUBLIC_NOT_ATTENDED", "ABSENT", "NOT_PARTICIPATED", "UNATTENDED"):
            rows = [r for r in rows if r.get("status") in ("NOT_ATTENDED", "PUBLIC_NOT_ATTENDED", "ABSENT") and r.get("username") and r.get("username") not in ("USERNAME_NOT_FOUND", "UNLINKED", "NO_HANDLE", "")]
        elif att_upper in ("ERRORS", "DATA_ERRORS", "DATA_ERROR", "FAILED", "MISSING_LEETCODE_USERNAME", "MISSING_USERNAME", "USERNAME_NOT_FOUND"):
            rows = [r for r in rows if r.get("status") in ("USERNAME_NOT_FOUND", "AUTH_REQUIRED", "SOURCE_UNAVAILABLE", "FETCH_ERROR", "FETCH_FAILED", "DATA_MISMATCH", "CONFLICT", "DATA_ERROR", "SOURCE_ERROR") or not r.get("username") or r.get("username") in ("USERNAME_NOT_FOUND", "UNLINKED", "NO_HANDLE", "")]
        elif att_upper in ("NOT_VERIFIED", "PENDING", "UNVERIFIED"):
            rows = [r for r in rows if r.get("status") in ("PENDING", "NOT_VERIFIED", "UNVERIFIED")]
        elif att_upper in ("ALL_ATTENDED", "PARTICIPATED"):
            rows = [r for r in rows if r.get("status") in ("PUBLIC", "PUBLIC_ATTENDED", "ATTENDED", "VIRTUAL", "VIRTUAL_ATTENDED")]

    indexed_rows = []
    for idx, r in enumerate(rows, 1):
        r_copy = dict(r)
        r_copy["s_no"] = idx
        indexed_rows.append(r_copy)

    tot = len(scope_rows)
    pub = sum(1 for r in scope_rows if r.get("status") in ("PUBLIC", "PUBLIC_ATTENDED", "ATTENDED"))
    virt = sum(1 for r in scope_rows if r.get("status") in ("VIRTUAL", "VIRTUAL_ATTENDED"))
    not_att = sum(1 for r in scope_rows if r.get("status") == "NOT_ATTENDED")
    not_verified = sum(1 for r in scope_rows if r.get("status") in ("NOT_VERIFIED", "PENDING", "UNVERIFIED"))
    errors = sum(1 for r in scope_rows if r.get("status") in ("USERNAME_NOT_FOUND", "AUTH_REQUIRED", "SOURCE_UNAVAILABLE", "FETCH_ERROR", "FETCH_FAILED", "DATA_MISMATCH", "CONFLICT", "DATA_ERROR", "SOURCE_ERROR") or not r.get("username") or r.get("username") in ("USERNAME_NOT_FOUND", "UNLINKED", "NO_HANDLE", ""))
    pending = sum(1 for r in scope_rows if r.get("status") == "PENDING")

    def _get_solved(r):
        def _is_q_solved(q_val):
            if q_val is True or q_val == 1 or q_val == "1" or str(q_val).lower() == "true":
                return 1
            try:
                return 1 if int(q_val or 0) > 0 else 0
            except (ValueError, TypeError):
                return 0

        q_sum = _is_q_solved(r.get("q1")) + _is_q_solved(r.get("q2")) + _is_q_solved(r.get("q3")) + _is_q_solved(r.get("q4"))
        ts = r.get("total_solved") or r.get("problems_solved") or r.get("total_contest_solved") or r.get("score_solved")
        if ts is not None and ts != "" and ts != "—":
            try:
                if isinstance(ts, str) and '/' in ts:
                    v = int(ts.split('/')[0].strip())
                else:
                    v = int(ts)
                if v > q_sum:
                    return v
            except (ValueError, TypeError):
                pass
        return q_sum

    q4 = sum(1 for r in scope_rows if _get_solved(r) >= 4 and r.get("status") in ("PUBLIC", "VIRTUAL", "PUBLIC_ATTENDED", "VIRTUAL_ATTENDED", "ATTENDED"))
    q3 = sum(1 for r in scope_rows if _get_solved(r) == 3 and r.get("status") in ("PUBLIC", "VIRTUAL", "PUBLIC_ATTENDED", "VIRTUAL_ATTENDED", "ATTENDED"))
    q2 = sum(1 for r in scope_rows if _get_solved(r) == 2 and r.get("status") in ("PUBLIC", "VIRTUAL", "PUBLIC_ATTENDED", "VIRTUAL_ATTENDED", "ATTENDED"))
    q1 = sum(1 for r in scope_rows if _get_solved(r) == 1 and r.get("status") in ("PUBLIC", "VIRTUAL", "PUBLIC_ATTENDED", "VIRTUAL_ATTENDED", "ATTENDED"))

    pct = round(((pub + virt) / max(1, tot)) * 100.0, 1)

    base_metrics = base_dataset.get("metrics", {})
    metrics = {
        "contestName": base_metrics.get("contestName"),
        "totalStudents": tot,
        "officialAttended": pub,
        "public": pub,
        "virtualAttended": virt,
        "virtual": virt,
        "notAttended": not_att,
        "notVerified": not_verified,
        "pending": pending,
        "errors": errors,
        "dataErrors": errors,
        "participationPercentage": pct,
        "q4Count": q4,
        "q3Count": q3,
        "q2Count": q2,
        "q1Count": q1,
        "last_synced": (base_metrics and base_metrics.get("last_synced")) or base_dataset.get("generatedAtIST") or format_ist(now_ist()),
        "generatedAtIST": (base_metrics and base_metrics.get("last_synced")) or base_dataset.get("generatedAtIST") or format_ist(now_ist())
    }

    status_counts = {
        "PUBLIC": pub,
        "VIRTUAL": virt,
        "NOT_ATTENDED": not_att,
        "NOT_VERIFIED": not_verified,
        "PENDING": pending,
        "SOURCE_UNAVAILABLE": sum(1 for r in scope_rows if r.get("status") == "SOURCE_UNAVAILABLE"),
        "AUTH_REQUIRED": sum(1 for r in scope_rows if r.get("status") == "AUTH_REQUIRED"),
        "USERNAME_NOT_FOUND": sum(1 for r in scope_rows if r.get("status") == "USERNAME_NOT_FOUND"),
        "FETCH_FAILED": sum(1 for r in scope_rows if r.get("status") in ("FETCH_ERROR", "FETCH_FAILED")),
        "CONFLICT": sum(1 for r in scope_rows if r.get("status") == "CONFLICT"),
        "DATA_MISMATCH": sum(1 for r in scope_rows if r.get("status") == "DATA_MISMATCH")
    }

    scoped_dept_stats, scoped_year_stats = _aggregate_scoped_dept_year_stats(
        scope_rows, base_dataset.get("departmentStats")
    )
    return {
        "sessionId": base_dataset.get("sessionId"),
        "contestId": base_dataset.get("contestId"),
        "contestName": base_dataset.get("contestName"),
        "sessionDate": base_dataset.get("sessionDate"),
        "status": base_dataset.get("status"),
        "isLive": base_dataset.get("isLive"),
        "isScheduled": base_dataset.get("isScheduled"),
        "isFinalized": base_dataset.get("isFinalized"),
        "generatedAtIST": base_dataset.get("generatedAtIST"),
        "rows": indexed_rows,
        "all_rows": indexed_rows,
        "metrics": metrics,
        "statusCounts": status_counts,
        "departmentStats": base_dataset.get("departmentStats"),
        "yearStats": base_dataset.get("yearStats"),
        "scopedDepartmentStats": scoped_dept_stats,
        "scopedYearStats": scoped_year_stats,
        "dataQualityIssues": [i for i in base_dataset.get("dataQualityIssues", []) if (dept == "ALL" or i.get("dept") == dept) and (year == "ALL" or i.get("year") == year)],
        "reconciliation": base_dataset.get("reconciliation")
    }

def _build_canonical_contest_dataset_internal(
    session_id: int,
    session_obj: WeeklySession,
    db: Session,
    dept: str,
    year: str,
    attendance: str,
    current_user: Optional[User]
) -> Dict[str, Any]:

    # 1. Fetch Authoritative Master Students with eager loaded department
    from sqlalchemy.orm import joinedload
    from backend.services.authorization_service import apply_role_based_student_filter
    
    student_query = db.query(Student).options(
        joinedload(Student.department)
    ).filter(
        (Student.is_active == True) | (Student.is_active.is_(None))
    )
    if current_user:
        student_query = apply_role_based_student_filter(student_query, current_user, db)
    
    def _is_real_student_record(reg_no: Optional[str], name: Optional[str]) -> bool:
        reg = (reg_no or "").upper().strip()
        nm = (name or "").upper().strip()
        if not reg or reg.startswith("TEST") or reg.startswith("CONCUR") or reg.startswith("HARDENING") or reg.startswith("7322STU") or reg.startswith("REG_"):
            return False
        if "TEST" in nm or "DUMMY" in nm or "CONCURRENT" in nm or "PROFILE ONLY" in nm:
            return False
        return True

    all_master_students = [s for s in student_query.order_by(Student.id.asc()).all() if _is_real_student_record(str(s.reg_no) if s.reg_no is not None else None, str(s.name) if s.name is not None else None)]
    total_master_count = len(all_master_students)
    
    student_ids = [s.id for s in all_master_students]
    from backend.models import LeetCodeProfileStats
    stats_records = db.query(LeetCodeProfileStats).filter(LeetCodeProfileStats.student_id.in_(student_ids)).all() if student_ids else []
    stats_map = {stat.student_id: stat for stat in stats_records}

    # 2. Fetch Contest Results for this Session
    public_results = db.query(WeeklyPublicResult).filter(WeeklyPublicResult.session_id == session_id).all()
    public_res_map = {r.student_id: r for r in public_results}

    from backend.models import PreviousWeekParticipationRecord
    pw_results = db.query(PreviousWeekParticipationRecord).filter(PreviousWeekParticipationRecord.session_id == session_id).all()
    pw_res_map = {r.student_id: r for r in pw_results}

    virtual_results = db.query(WeeklyVirtualResult).filter(WeeklyVirtualResult.session_id == session_id).all()
    virtual_res_map = {r.student_id: r for r in virtual_results}

    import pytz
    ist_tz = pytz.timezone("Asia/Kolkata")

    session_date_val = getattr(session_obj, "session_date", None)
    if not session_date_val:
        s_date = datetime.datetime.now(ist_tz).date()
    elif isinstance(session_date_val, datetime.date):
        s_date = session_date_val
    else:
        try:
            parts = [int(p) for p in str(session_date_val).replace(".", "-").split("-") if p.isdigit()]
            if len(parts) >= 3:
                s_date = datetime.date(parts[0], parts[1], parts[2]) if parts[0] > 1000 else datetime.date(parts[2], parts[1], parts[0])
            else:
                s_date = datetime.datetime.now(ist_tz).date()
        except Exception:
            s_date = datetime.datetime.now(ist_tz).date()

    # Time Windows in IST and UTC:
    # 08:00 AM IST to 09:30 AM IST = PUBLIC window
    # 09:31 AM IST to 10:00 PM IST (22:00:00 IST) = VIRTUAL practice window
    # Post 10:00 PM IST (22:00:00 IST) = IGNORE all new solves
    lock_0930_ist = ist_tz.localize(datetime.datetime.combine(s_date, datetime.time(9, 30, 0)))
    cutoff_1000pm_ist = ist_tz.localize(datetime.datetime.combine(s_date, datetime.time(22, 0, 0)))

    lock_0930_utc = lock_0930_ist.astimezone(pytz.utc).replace(tzinfo=None)
    cutoff_1000pm_utc = cutoff_1000pm_ist.astimezone(pytz.utc).replace(tzinfo=None)

    from backend.models import ContestPostPracticeEvidence, OfficialWeeklySnapshot, StudentStatSnapshot
    post_practice_records = db.query(ContestPostPracticeEvidence).filter(ContestPostPracticeEvidence.session_id == session_id).all()
    post_practice_map = {r.student_id: r for r in post_practice_records}

    locked_snapshot_map = {}
    snapshots = db.query(OfficialWeeklySnapshot).filter(OfficialWeeklySnapshot.session_id == session_id).all()
    for snapshot in snapshots:
        if snapshot and snapshot.dataset:
            try:
                import json
                ds = snapshot.dataset
                if isinstance(ds, str):
                    ds = json.loads(ds)
                if isinstance(ds, dict):
                    ds = ds.get("rows", []) or ds.get("students", []) or ds.get("dataset", [])
                    for item in ds:
                        if isinstance(item, dict):
                            reg = item.get("reg_no") or item.get("register_number") or item.get("regNo")
                            # DO NOT use "total_solved" here: in OfficialWeeklySnapshot, total_solved is contest solves (0..4), NOT cumulative profile solves!
                            sol = item.get("cumulative_solved") or item.get("total_solved_profile") or item.get("profile_solved") or item.get("profile_total_solved")
                            if reg and sol is not None and sol != "":
                                try:
                                    v_sol = int(sol)
                                    if v_sol > 0:
                                        locked_snapshot_map[reg.strip().upper()] = v_sol
                                except (ValueError, TypeError):
                                    pass
            except Exception:
                pass

    # Single bulk query for all StudentStatSnapshot rows up to 10:00 PM IST (zero N+1 queries)
    all_time_window_snapshots = db.query(StudentStatSnapshot).filter(
        StudentStatSnapshot.student_id.in_(student_ids),
        StudentStatSnapshot.captured_at <= cutoff_1000pm_utc
    ).order_by(StudentStatSnapshot.student_id.asc(), StudentStatSnapshot.captured_at.asc()).all() if student_ids else []

    from collections import defaultdict
    snaps_by_student = defaultdict(list)
    for sn in all_time_window_snapshots:
        snaps_by_student[sn.student_id].append(sn)

    from collections import Counter, defaultdict
    username_counts = Counter(
        s.username.strip().lower() for s in all_master_students
        if s.username and str(s.username).strip() and str(s.username).strip().upper() not in ("USERNAME_NOT_FOUND", "UNLINKED", "NO_HANDLE")
    )

    canonical_rows: List[Dict[str, Any]] = []
    data_quality_issues: List[Dict[str, Any]] = []

    # Category counts - strictly 4 mutually exclusive categories
    status_counts = {
        "PUBLIC": 0,
        "VIRTUAL": 0,
        "NOT_ATTENDED": 0,
        "DATA_ERROR": 0
    }

    # Department and Year aggregators for active production departments
    dept_stats_map: Dict[str, Dict[str, Any]] = {
        "CSE": {"name": "Computer Science and Engineering", "total": 0, "public": 0, "virtual": 0, "not_attended": 0, "pending": 0, "errors": 0, "q4": 0, "q3": 0, "q2": 0, "q1": 0},
        "CSE(CS)": {"name": "Computer Science and Engineering (Cyber Security)", "total": 0, "public": 0, "virtual": 0, "not_attended": 0, "pending": 0, "errors": 0, "q4": 0, "q3": 0, "q2": 0, "q1": 0},
        "CSE(IOT)": {"name": "Computer Science and Engineering (Internet of Things)", "total": 0, "public": 0, "virtual": 0, "not_attended": 0, "pending": 0, "errors": 0, "q4": 0, "q3": 0, "q2": 0, "q1": 0},
        "IT": {"name": "Information Technology", "total": 0, "public": 0, "virtual": 0, "not_attended": 0, "pending": 0, "errors": 0, "q4": 0, "q3": 0, "q2": 0, "q1": 0},
        "AIDS": {"name": "Artificial Intelligence and Data Science", "total": 0, "public": 0, "virtual": 0, "not_attended": 0, "pending": 0, "errors": 0, "q4": 0, "q3": 0, "q2": 0, "q1": 0},
        "ECE": {"name": "Electronics and Communication Engineering", "total": 0, "public": 0, "virtual": 0, "not_attended": 0, "pending": 0, "errors": 0, "q4": 0, "q3": 0, "q2": 0, "q1": 0},
        "EEE": {"name": "Electrical and Electronics Engineering", "total": 0, "public": 0, "virtual": 0, "not_attended": 0, "pending": 0, "errors": 0, "q4": 0, "q3": 0, "q2": 0, "q1": 0},
        "AGRI": {"name": "Agricultural Engineering", "total": 0, "public": 0, "virtual": 0, "not_attended": 0, "pending": 0, "errors": 0, "q4": 0, "q3": 0, "q2": 0, "q1": 0},
        "MECH": {"name": "Mechanical Engineering", "total": 0, "public": 0, "virtual": 0, "not_attended": 0, "pending": 0, "errors": 0, "q4": 0, "q3": 0, "q2": 0, "q1": 0},
        "CIVIL": {"name": "Civil Engineering", "total": 0, "public": 0, "virtual": 0, "not_attended": 0, "pending": 0, "errors": 0, "q4": 0, "q3": 0, "q2": 0, "q1": 0},
    }

    year_stats_map: Dict[str, Dict[str, Any]] = {
        "I": {"label": "I Year", "total": 0, "public": 0, "virtual": 0, "not_attended": 0, "pending": 0, "errors": 0, "q4": 0, "q3": 0, "q2": 0, "q1": 0},
        "II": {"label": "II Year", "total": 0, "public": 0, "virtual": 0, "not_attended": 0, "pending": 0, "errors": 0, "q4": 0, "q3": 0, "q2": 0, "q1": 0},
        "III": {"label": "III Year", "total": 0, "public": 0, "virtual": 0, "not_attended": 0, "pending": 0, "errors": 0, "q4": 0, "q3": 0, "q2": 0, "q1": 0},
        "IV": {"label": "IV Year", "total": 0, "public": 0, "virtual": 0, "not_attended": 0, "pending": 0, "errors": 0, "q4": 0, "q3": 0, "q2": 0, "q1": 0}
    }

    from backend.routes.weekly_contests import _build_q_timing

    class _TimingProxy:
        pass

    q4_all = q3_all = q2_all = q1_all = 0

    for idx, student in enumerate(all_master_students, start=1):
        s_id = student.id
        reg_no = (student.reg_no or "").strip().upper()
        name = (student.name or "").strip().upper()
        p_res = public_res_map.get(s_id)
        v_res = virtual_res_map.get(s_id)

        dept_raw = (student.department.code if student.department else None) or (p_res.dept if p_res else None) or "CSE(CS)"
        reg_upper = (reg_no or "").upper()
        
        if "CC" in reg_upper:
            dept_raw = "CSE(CS)"
        elif "CI" in reg_upper or "CIR" in reg_upper:
            dept_raw = "CSE(IOT)"
        elif "IT" in reg_upper or "ITL" in reg_upper:
            dept_raw = "IT"

        dept_code = str(dept_raw).strip().upper()
        if dept_code in ("CSE(IOT)", "IOT", "CSE_IOT", "CSE (IOT)"):
            dept_code = "CSE(IOT)"
        elif dept_code in ("CSE(CS)", "CS", "CYBER", "CYBER SECURITY", "CSE_CS", "CSE (CS)"):
            dept_code = "CSE(CS)"
        elif dept_code in ("IT", "INFORMATION TECHNOLOGY", "INFO TECH"):
            dept_code = "IT"
        elif dept_code in ("CSE", "COMPUTER SCIENCE", "COMPUTER SCIENCE AND ENGINEERING"):
            dept_code = "CSE"
        elif dept_code in ("AIDS", "AI&DS", "AI AND DS", "ARTIFICIAL INTELLIGENCE"):
            dept_code = "AIDS"
        elif dept_code in ("ECE", "ELECTRONICS AND COMMUNICATION"):
            dept_code = "ECE"
        elif dept_code in ("EEE", "ELECTRICAL AND ELECTRONICS"):
            dept_code = "EEE"
        elif dept_code in ("AGRI", "AGRICULTURE", "AGRICULTURAL"):
            dept_code = "AGRI"
        elif dept_code in ("MECH", "MECHANICAL"):
            dept_code = "MECH"
        elif dept_code in ("CIVIL"):
            dept_code = "CIVIL"
        elif not dept_code or dept_code in ("NONE", "UNKNOWN", "NULL"):
            dept_code = "OTHER"

        year_level = student.year_level or (p_res.year if p_res else None) or "III"
        if reg_upper.startswith("732225") or "25CC" in reg_upper or "25CI" in reg_upper:
            year_level = "II"
        elif reg_upper.startswith("732224") or "24CC" in reg_upper or "24CI" in reg_upper or "24CIR" in reg_upper:
            year_level = "III"
        elif reg_upper.startswith("23") or reg_upper.startswith("732223") or "23CC" in reg_upper or "23CI" in reg_upper:
            year_level = "IV"

        username = student.username or ""
        clean_username = username.strip()
        profile_url = student.leetcode_url or (f"https://leetcode.com/u/{clean_username}" if clean_username else "")
        stat_obj = stats_map.get(s_id)

        # 09:30 AM IST Baseline Snapshot Determination
        locked_sol = locked_snapshot_map.get(reg_upper)
        student_snaps = snaps_by_student.get(s_id, [])

        # Strict Contest-Day Window: Baseline within 24h prior to 09:30 AM IST on contest day
        window_start_utc = lock_0930_utc - datetime.timedelta(hours=24)
        pre_930_snaps = [sn for sn in student_snaps if window_start_utc <= sn.captured_at <= lock_0930_utc]
        practice_window_snaps = [sn for sn in student_snaps if lock_0930_utc < sn.captured_at <= cutoff_1000pm_utc]

        if locked_sol is not None and locked_sol > 0:
            baseline_solves = locked_sol
        elif pre_930_snaps and pre_930_snaps[-1].total_solved is not None and pre_930_snaps[-1].total_solved > 0:
            baseline_solves = pre_930_snaps[-1].total_solved
        else:
            baseline_solves = None

        if practice_window_snaps:
            latest_snap_10pm = practice_window_snaps[-1]
            latest_solves_10pm = latest_snap_10pm.total_solved
            latest_snap_time_10pm = latest_snap_10pm.captured_at
        else:
            latest_snap_10pm = None
            latest_solves_10pm = None
            latest_snap_time_10pm = None

        # EVIDENCE-FIRST: Positive practice delta requires an established, authentic pre-9:30 AM baseline.
        # NEVER compute positive delta when baseline is None or 0 without pre-contest verification.
        if latest_solves_10pm is not None and baseline_solves is not None and baseline_solves > 0 and latest_solves_10pm > baseline_solves:
            post_930_diff = latest_solves_10pm - baseline_solves
        else:
            post_930_diff = 0

        virtual_attributed_solves = min(4, max(0, post_930_diff))

        # Check Official Public Contest Evidence (08:00 AM - 09:30 AM IST)
        p_raw_st = str(p_res.participation_status) if (p_res and p_res.participation_status) else None
        p_fetch_st = str(p_res.fetch_status) if (p_res and p_res.fetch_status) else None
        p_status = normalize_participation_status(p_raw_st, p_fetch_st)
        p_sol_cnt = (p_res.total_contest_solved or 0) if p_res else 0

        is_scheduled_future = getattr(session_obj, "status", None) == "SCHEDULED"

        is_public = (
            not is_scheduled_future and
            p_res is not None and
            p_status in ("PUBLIC", "PUBLIC_ATTENDED", "ATTENDED", "OFFICIAL") and
            (
                p_sol_cnt > 0
                or (p_res.contest_rank is not None and p_res.contest_rank > 0)
                or (
                    getattr(p_res, "fetch_status", None) == "SUCCESS"
                    and getattr(p_res, "confidence", None) == "VERIFIED"
                )
            )
        )

        # Check Virtual Practice Evidence (09:31 AM - 10:00 PM IST)
        v_sol_cnt = (v_res.total_contest_solved or 0) if v_res else 0
        v_raw_st = str(v_res.participation_status) if (v_res and v_res.participation_status) else None
        v_status = normalize_participation_status(v_raw_st) if v_res else None
        post_ev = post_practice_map.get(s_id)

        v_has_real_delta = (latest_solves_10pm is not None and baseline_solves is not None and latest_solves_10pm > baseline_solves)

        v_evidence_source = None
        v_evidence_timestamp = None

        # GOLDEN ANTI-FRAUD RULE: NO VERIFIED CONTEST EVIDENCE = NO VIRTUAL ATTRIBUTION
        if is_scheduled_future:
            has_virtual_evidence = False
            v_attributed = 0
        elif v_res is not None and (v_sol_cnt > 0 or v_status == "VIRTUAL") and (v_has_real_delta or post_ev is not None or getattr(v_res, "source_type", None) == "TELEMETRY_VERIFIED"):
            has_virtual_evidence = True
            v_attributed = v_sol_cnt if v_sol_cnt > 0 else virtual_attributed_solves
            v_evidence_source = getattr(v_res, "source_type", None) or "Official LeetCode Virtual Telemetry"
            v_ev_dt = getattr(v_res, "updated_at", None) or getattr(v_res, "created_at", None) or lock_0930_ist
            v_evidence_timestamp = v_ev_dt.isoformat() if hasattr(v_ev_dt, "isoformat") else str(v_ev_dt)
        elif post_ev is not None:
            has_virtual_evidence = True
            v_attributed = 1
            v_evidence_source = getattr(post_ev, "evidence_type", None) or "Post-Contest Forensics Evidence"
            v_ev_dt = getattr(post_ev, "submission_time", None) or getattr(post_ev, "created_at", None) or lock_0930_ist
            v_evidence_timestamp = v_ev_dt.isoformat() if hasattr(v_ev_dt, "isoformat") else str(v_ev_dt)
        else:
            has_virtual_evidence = False
            v_attributed = 0

        # DETERMINISTIC DECISION TREE (SECTION 10 & MASTER RULE)
        # Check Identity Validity FIRST (Section 9)
        is_duplicate_username = (
            bool(clean_username) and 
            clean_username.lower() in username_counts and 
            username_counts[clean_username.lower()] > 1
        )
        is_identity_invalid = (
            not clean_username or 
            len(clean_username) < 2 or 
            clean_username.upper() in ("USERNAME_NOT_FOUND", "UNLINKED", "NO_HANDLE", "NONE", "NULL") or
            is_duplicate_username or
            p_status in ("USERNAME_NOT_FOUND", "INVALID_USERNAME", "AUTH_REQUIRED", "BLOCKED", "FETCH_FAILED", "FETCH_ERROR", "SOURCE_UNAVAILABLE", "DATA_MISMATCH", "CONFLICT")
        )

        error_reason = str(p_res.error_reason) if (p_res and p_res.error_reason) else (str(getattr(v_res, "error_reason", "")) if (v_res and getattr(v_res, "error_reason", None)) else None)

        if is_identity_invalid:
            canon_status = "DATA_ERROR"
            if is_duplicate_username:
                error_reason = f"Duplicate conflicting LeetCode identity: '{clean_username}' assigned to multiple master student records"
            elif not clean_username or len(clean_username) < 2 or clean_username.upper() in ("USERNAME_NOT_FOUND", "UNLINKED", "NO_HANDLE"):
                error_reason = "LeetCode username unlinked or missing in Student Master"
            else:
                error_reason = error_reason or f"LeetCode identity / fetch validation failure ({p_status})"
        elif is_public:
            canon_status = "PUBLIC"
            error_reason = None
        elif has_virtual_evidence:
            canon_status = "VIRTUAL"
            error_reason = None
        else:
            canon_status = "NOT_ATTENDED"
            error_reason = None

        is_participant = canon_status in ("PUBLIC", "VIRTUAL")

        # Questions & Solved Count Population
        if canon_status == "PUBLIC" and p_res:
            q1_val = 1 if (p_res.q1 and p_res.q1 >= 1) else 0
            q2_val = 1 if (p_res.q2 and p_res.q2 >= 1) else 0
            q3_val = 1 if (p_res.q3 and p_res.q3 >= 1) else 0
            q4_val = 1 if (p_res.q4 and p_res.q4 >= 1) else 0
            q_sum = q1_val + q2_val + q3_val + q4_val
            solved_val = min(4, p_sol_cnt) if p_sol_cnt > 0 else min(4, q_sum)
            if q_sum != solved_val:
                q1_val = 1 if solved_val >= 1 else 0
                q2_val = 1 if solved_val >= 2 else 0
                q3_val = 1 if solved_val >= 3 else 0
                q4_val = 1 if solved_val >= 4 else 0
            score_val = p_res.contest_score or (q1_val * 3 + q2_val * 4 + q3_val * 5 + q4_val * 6)
            rank_val = p_res.contest_rank
            rating_val = p_res.contest_rating
            evidence_source_str = "LeetCode Official Public Contest (08:00–09:30 AM IST)"
            p_fetched_dt = getattr(p_res, "last_fetched_at", None) or lock_0930_ist
            evidence_timestamp_str = p_fetched_dt.isoformat() if hasattr(p_fetched_dt, "isoformat") else str(p_fetched_dt)
            classification_reason_str = "Verified Official LeetCode Contest Participation (08:00-09:30 AM IST)"
        elif canon_status == "VIRTUAL":
            if v_res is not None and (v_res.total_contest_solved or 0) > 0:
                q1_v_raw = getattr(v_res, "q1", 0) or 0
                q2_v_raw = getattr(v_res, "q2", 0) or 0
                q3_v_raw = getattr(v_res, "q3", 0) or 0
                q4_v_raw = getattr(v_res, "q4", 0) or 0
                q1_val = 1 if q1_v_raw >= 1 else 0
                q2_val = 1 if q2_v_raw >= 1 else 0
                q3_val = 1 if q3_v_raw >= 1 else 0
                q4_val = 1 if q4_v_raw >= 1 else 0
                solved_val = min(4, q1_val + q2_val + q3_val + q4_val)
                if solved_val == 0 and v_res.total_contest_solved:
                    solved_val = min(4, v_res.total_contest_solved)
                if (q1_val + q2_val + q3_val + q4_val == 0) and solved_val > 0:
                    q1_val = 1 if solved_val >= 1 else 0
                    q2_val = 1 if solved_val >= 2 else 0
                    q3_val = 1 if solved_val >= 3 else 0
                    q4_val = 1 if solved_val >= 4 else 0
                score_val = getattr(v_res, "contest_score", None) or (q1_val * 3 + q2_val * 4 + q3_val * 5 + q4_val * 6)
            elif post_ev is not None:
                q_num = getattr(post_ev, "question_number", 1) or 1
                q1_val = 1 if q_num == 1 else 0
                q2_val = 1 if q_num == 2 else 0
                q3_val = 1 if q_num == 3 else 0
                q4_val = 1 if q_num == 4 else 0
                solved_val = 1
                score_val = (q1_val * 3 + q2_val * 4 + q3_val * 5 + q4_val * 6)
            else:
                solved_val = min(4, max(1, v_attributed)) if v_attributed > 0 else 0
                q1_val = 1 if solved_val >= 1 else 0
                q2_val = 1 if solved_val >= 2 else 0
                q3_val = 1 if solved_val >= 3 else 0
                q4_val = 1 if solved_val >= 4 else 0
                score_val = (q1_val * 3 + q2_val * 4 + q3_val * 5 + q4_val * 6)

            # Anti-Hallucination Difficulty Guard:
            # Q4 in Weekly Contests is ALWAYS Hard. If student has 0 hard solved in lifetime profile, Q4 CANNOT be solved.
            student_hard_solved = (stat_obj.hard_solved or 0) if stat_obj else 0
            student_med_solved = (stat_obj.medium_solved or 0) if stat_obj else 0
            if student_hard_solved == 0 and q4_val == 1:
                q4_val = 0
            if student_med_solved == 0 and student_hard_solved == 0:
                if q2_val == 1: q2_val = 0
                if q3_val == 1: q3_val = 0

            recomputed_solved = (q1_val or 0) + (q2_val or 0) + (q3_val or 0) + (q4_val or 0)
            if recomputed_solved == 0 and v_attributed == 0 and (v_res is None or (v_res.total_contest_solved or 0) == 0) and post_ev is None:
                canon_status = "NOT_ATTENDED"
                q1_val = None
                q2_val = None
                q3_val = None
                q4_val = None
                solved_val = 0
                score_val = None
                rank_val = None
                rating_val = None
                evidence_source_str = None
                evidence_timestamp_str = None
                classification_reason_str = "No Official Contest or Verified Practice Evidence Recorded"
            else:
                solved_val = min(4, recomputed_solved)
                score_val = ((q1_val or 0) * 3 + (q2_val or 0) * 4 + (q3_val or 0) * 5 + (q4_val or 0) * 6)
                rank_val = None
                rating_val = None
                evidence_source_str = v_evidence_source or "Post-Contest Virtual Practice Window (09:31 AM - 10:00 PM IST)"
                evidence_timestamp_str = v_evidence_timestamp or lock_0930_ist.isoformat()
                classification_reason_str = f"Verified Post-Contest Practice Submissions ({solved_val} solves in 09:31 AM - 10:00 PM IST window)"
        elif canon_status == "NOT_ATTENDED":
            q1_val = None
            q2_val = None
            q3_val = None
            q4_val = None
            solved_val = 0
            score_val = None
            rank_val = None
            rating_val = None
            evidence_source_str = None
            evidence_timestamp_str = None
            classification_reason_str = "No Official Contest or Verified Practice Evidence Recorded"
        else:
            # DATA_ERROR
            q1_val = None
            q2_val = None
            q3_val = None
            q4_val = None
            solved_val = None
            score_val = None
            rank_val = None
            rating_val = None
            evidence_source_str = None
            evidence_timestamp_str = None
            classification_reason_str = error_reason or "LeetCode identity / fetch validation failure"

        # Confidence tier based on evidence path
        if canon_status == "PUBLIC" and rank_val is not None:
            confidence_val = "HIGH"
        elif canon_status == "VIRTUAL" and solved_val is not None and solved_val > 0:
            confidence_val = "HIGH"
        elif canon_status == "NOT_ATTENDED":
            confidence_val = "HIGH"
        else:
            confidence_val = "LOW"

        # Track quality issues for non-standard statuses
        if canon_status == "DATA_ERROR":
            data_quality_issues.append({
                "reg_no": reg_no,
                "name": name,
                "type": "DATA_ERROR",
                "reason": error_reason or "LeetCode identity or fetch error",
                "source": "LeetCode GraphQL",
                "timestamp": p_res.last_fetched_at.isoformat() if (p_res and p_res.last_fetched_at) else None
            })

        # Update category counts
        status_counts[canon_status] = status_counts.get(canon_status, 0) + 1

        # Department aggregator
        dept_norm = dept_code if dept_code else "OTHER"
        if dept_norm not in dept_stats_map:
            dept_stats_map[dept_norm] = {"name": dept_norm, "total": 0, "public": 0, "virtual": 0, "not_attended": 0, "pending": 0, "errors": 0, "q4": 0, "q3": 0, "q2": 0, "q1": 0}

        dept_stats_map[dept_norm]["total"] += 1
        if canon_status == "PUBLIC":
            dept_stats_map[dept_norm]["public"] += 1
        elif canon_status == "VIRTUAL":
            dept_stats_map[dept_norm]["virtual"] += 1
        elif canon_status == "NOT_ATTENDED":
            dept_stats_map[dept_norm]["not_attended"] += 1
        else:
            dept_stats_map[dept_norm]["errors"] += 1

        if is_participant and solved_val:
            if solved_val >= 4: dept_stats_map[dept_norm]["q4"] += 1
            elif solved_val == 3: dept_stats_map[dept_norm]["q3"] += 1
            elif solved_val == 2: dept_stats_map[dept_norm]["q2"] += 1
            elif solved_val == 1: dept_stats_map[dept_norm]["q1"] += 1

        # Year aggregator
        y_str = str(year_level).strip().upper()
        yr_norm = normalize_year_param(y_str)

        if yr_norm in year_stats_map:
            year_stats_map[yr_norm]["total"] += 1
            if canon_status == "PUBLIC":
                year_stats_map[yr_norm]["public"] += 1
            elif canon_status == "VIRTUAL":
                year_stats_map[yr_norm]["virtual"] += 1
            elif canon_status == "NOT_ATTENDED":
                year_stats_map[yr_norm]["not_attended"] += 1
            else:
                year_stats_map[yr_norm]["errors"] += 1

            if is_participant and solved_val:
                if solved_val >= 4: year_stats_map[yr_norm]["q4"] += 1
                elif solved_val == 3: year_stats_map[yr_norm]["q3"] += 1
                elif solved_val == 2: year_stats_map[yr_norm]["q2"] += 1
                elif solved_val == 1: year_stats_map[yr_norm]["q1"] += 1

        if is_participant and solved_val:
            if solved_val >= 4: q4_all += 1
            elif solved_val == 3: q3_all += 1
            elif solved_val == 2: q2_all += 1
            elif solved_val == 1: q1_all += 1

        stat = stats_map.get(s_id)
        last_sync_dt = getattr(p_res, "last_fetched_at", None) if p_res else None
        utc_sync_dt = ensure_utc(last_sync_dt) if isinstance(last_sync_dt, datetime.datetime) else None

        pw_rec = pw_res_map.get(s_id)
        q1_sec = (getattr(p_res, "q1_observed_seconds", None) if p_res else None) or (getattr(pw_rec, "q1_observed_seconds", None) if pw_rec else None)
        q2_sec = (getattr(p_res, "q2_observed_seconds", None) if p_res else None) or (getattr(pw_rec, "q2_observed_seconds", None) if pw_rec else None)
        q3_sec = (getattr(p_res, "q3_observed_seconds", None) if p_res else None) or (getattr(pw_rec, "q3_observed_seconds", None) if pw_rec else None)
        q4_sec = (getattr(p_res, "q4_observed_seconds", None) if p_res else None) or (getattr(pw_rec, "q4_observed_seconds", None) if pw_rec else None)

        observed_secs_list = [s for s in [q1_sec, q2_sec, q3_sec, q4_sec] if s is not None and isinstance(s, (int, float)) and s > 0]
        calc_finish_s = max(observed_secs_list) if observed_secs_list else None
        p_fin = getattr(p_res, "finish_time", None) if p_res else None
        pw_fin = getattr(pw_rec, "finish_time", None) if pw_rec else None
        v_fin = getattr(v_res, "finish_time", None) if v_res else None
        real_finish_time = p_fin or pw_fin or v_fin or (str(calc_finish_s) if calc_finish_s is not None else None)

        ev_data = {}
        if p_res and getattr(p_res, "evidence_json", None):
            try:
                ev_data = json.loads(p_res.evidence_json) if isinstance(p_res.evidence_json, str) else (p_res.evidence_json or {})
            except Exception:
                ev_data = {}

        q1_lang = ev_data.get("q1_lang") if ev_data else None
        q2_lang = ev_data.get("q2_lang") if ev_data else None
        q3_lang = ev_data.get("q3_lang") if ev_data else None
        q4_lang = ev_data.get("q4_lang") if ev_data else None
        q1_sub = ev_data.get("q1_sub_id") if ev_data else None
        q2_sub = ev_data.get("q2_sub_id") if ev_data else None
        q3_sub = ev_data.get("q3_sub_id") if ev_data else None
        q4_sub = ev_data.get("q4_sub_id") if ev_data else None
        solve_timeline = getattr(p_res, "solve_timeline", None) or (ev_data.get("solve_timeline") if ev_data else None)

        # Reuse lightweight timing proxy wrapper to pass actual observed seconds to _build_q_timing
        t_proxy = _TimingProxy()
        t_proxy.q1 = q1_val
        t_proxy.q2 = q2_val
        t_proxy.q3 = q3_val
        t_proxy.q4 = q4_val
        t_proxy.q1_observed_seconds = q1_sec
        t_proxy.q2_observed_seconds = q2_sec
        t_proxy.q3_observed_seconds = q3_sec
        t_proxy.q4_observed_seconds = q4_sec
        t_proxy.q1_estimated_seconds = None
        t_proxy.q2_estimated_seconds = None
        t_proxy.q3_estimated_seconds = None
        t_proxy.q4_estimated_seconds = None
        t_proxy.q1_time_source = "OBSERVED_LIVE" if q1_sec else None
        t_proxy.q2_time_source = "OBSERVED_LIVE" if q2_sec else None
        t_proxy.q3_time_source = "OBSERVED_LIVE" if q3_sec else None
        t_proxy.q4_time_source = "OBSERVED_LIVE" if q4_sec else None
        t_proxy.q1_lang = q1_lang
        t_proxy.q2_lang = q2_lang
        t_proxy.q3_lang = q3_lang
        t_proxy.q4_lang = q4_lang
        t_proxy.q1_sub_id = q1_sub
        t_proxy.q2_sub_id = q2_sub
        t_proxy.q3_sub_id = q3_sub
        t_proxy.q4_sub_id = q4_sub

        row_item = {
            "s_no": idx,
            "student_id": s_id,
            "reg_no": reg_no,
            "name": name,
            "dept": dept_norm,
            "year": yr_norm,
            "college": getattr(student, "college", "NEC") or "NEC",
            "username": username,
            "leetcode_username": username,
            "accommodation": getattr(student, "accommodation", "") or "—",
            "twelfth_cutoff": float(student.twelfth_cutoff) if (hasattr(student, "twelfth_cutoff") and student.twelfth_cutoff is not None) else None,  # type: ignore
            "cutoff": float(student.twelfth_cutoff) if (hasattr(student, "twelfth_cutoff") and student.twelfth_cutoff is not None) else None,  # type: ignore
            "profile_url": profile_url,
            "profile_rank": (latest_snap_10pm.global_rank if latest_snap_10pm else None) or (stat.public_profile_ranking if stat else None),
            "site_rank": (latest_snap_10pm.global_rank if latest_snap_10pm else None) or (stat.public_profile_ranking if stat else None),
            "profile_total_solved": (latest_snap_10pm.total_solved if latest_snap_10pm else None) or (stat.total_solved if stat else 0),
            "easy_solved": (latest_snap_10pm.easy_solved if latest_snap_10pm else None) or (stat.easy_solved if stat else None),
            "medium_solved": (latest_snap_10pm.medium_solved if latest_snap_10pm else None) or (stat.medium_solved if stat else None),
            "hard_solved": (latest_snap_10pm.hard_solved if latest_snap_10pm else None) or (stat.hard_solved if stat else None),
            "category": canon_status,
            "status": canon_status,
            "participation_status": canon_status,
            "confidence": confidence_val,
            "contest": session_obj.contest_name,
            "contest_id": session_obj.contest_id,
            "contest_name": session_obj.contest_name,
            "session_date": session_obj.session_date,
            "q1": q1_val,
            "q2": q2_val,
            "q3": q3_val,
            "q4": q4_val,
            "finish_time": real_finish_time,
            "q1_observed_seconds": q1_sec,
            "q2_observed_seconds": q2_sec,
            "q3_observed_seconds": q3_sec,
            "q4_observed_seconds": q4_sec,
            "q1_lang": q1_lang,
            "q2_lang": q2_lang,
            "q3_lang": q3_lang,
            "q4_lang": q4_lang,
            "solve_timeline": solve_timeline,
            "q_timing": _build_q_timing(t_proxy) if (is_participant and canon_status == "PUBLIC") else None,
            "total_solved": solved_val,
            "solved": f"{solved_val}/4" if (is_participant and solved_val is not None) else ("0/4" if canon_status == "NOT_ATTENDED" else "—"),
            "total_contest_solved": solved_val,
            "contest_score": score_val,
            "score": score_val,
            "contest_rank": rank_val,
            "contest_global_rank": stat.contest_global_ranking if stat else None,
            "rank": rank_val,
            "global_rank": stat.contest_global_ranking if (stat and stat.contest_global_ranking is not None) else ((latest_snap_10pm.global_rank if latest_snap_10pm else None) or (stat.public_profile_ranking if stat else None)),
            "contest_rating": rating_val or (latest_snap_10pm.contest_rating if latest_snap_10pm else None) or (stat.contest_rating if stat else None),
            "rating": rating_val or (latest_snap_10pm.contest_rating if latest_snap_10pm else None) or (stat.contest_rating if stat else None),
            "data_source": "LeetCode GraphQL (userContestRankingHistory)",
            "verification_status": "VERIFIED" if is_participant or canon_status == "NOT_ATTENDED" else "DATA_ERROR",
            "evidence_status": "VERIFIED" if is_participant or canon_status == "NOT_ATTENDED" else "DATA_ERROR",
            "evidence_source": evidence_source_str,
            "evidence_timestamp": evidence_timestamp_str,
            "practice_delta": post_930_diff,
            "post_930_diff": post_930_diff,
            "baseline_solved": baseline_solves,
            "baseline_solves_0930": baseline_solves,
            "latest_solved": latest_solves_10pm,
            "latest_solves_10pm": latest_solves_10pm,
            "verified_practice_solves": v_attributed if canon_status == "VIRTUAL" else 0,
            "classification_reason": classification_reason_str,
            "error_reason": error_reason,
            "last_synced_at": utc_sync_dt.isoformat() if utc_sync_dt else None
        }
        canonical_rows.append(row_item)

    # 3. Apply Filters Dynamically to Rows
    filtered_rows = canonical_rows
    if dept and dept != "ALL":
        d_upper = dept.upper()
        if d_upper in ("CSE(CS)", "CS", "CYBER", "CSE(CYBER SECURITY)"):
            filtered_rows = [r for r in filtered_rows if ("(CS)" in str(r.get("dept","")).upper() or "CYBER" in str(r.get("dept","")).upper() or str(r.get("dept","")).upper().endswith("CS") or str(r.get("dept","")) == "CSE(CS)")]
        elif d_upper in ("CSE(IOT)", "IOT"):
            filtered_rows = [r for r in filtered_rows if "IOT" in str(r.get("dept","")).upper()]
        elif d_upper in ("IT", "INFORMATION"):
            filtered_rows = [r for r in filtered_rows if ("IT" in str(r.get("dept","")).upper() or "INFO" in str(r.get("dept","")).upper())]
        else:
            filtered_rows = [r for r in filtered_rows if str(r.get("dept","")).upper() == d_upper]

    if year and year != "ALL":
        y_upper = year.upper()
        if y_upper in ("2", "II"):
            filtered_rows = [r for r in filtered_rows if str(r.get("year","")).upper() in ("2", "II", "2ND")]
        elif y_upper in ("3", "III"):
            filtered_rows = [r for r in filtered_rows if str(r.get("year","")).upper() in ("3", "III", "3RD")]
        elif y_upper in ("4", "IV"):
            filtered_rows = [r for r in filtered_rows if str(r.get("year","")).upper() in ("4", "IV", "4TH", "FINAL")]
        else:
            filtered_rows = [r for r in filtered_rows if str(r.get("year","")).upper() == y_upper]

    dept_year_rows = list(filtered_rows)
    if attendance and attendance != "ALL":
        att_u = attendance.upper().strip()
        if att_u in ("PUBLIC", "PUBLIC_ATTENDED", "ATTENDED", "OFFICIAL"):
            filtered_rows = [r for r in filtered_rows if r["status"] == "PUBLIC"]
        elif att_u in ("VIRTUAL", "VIRTUAL_ATTENDED"):
            filtered_rows = [r for r in filtered_rows if r["status"] == "VIRTUAL"]
        elif att_u in ("NOT_ATTENDED", "PUBLIC_NOT_ATTENDED", "ABSENT"):
            filtered_rows = [r for r in filtered_rows if r["status"] == "NOT_ATTENDED"]
        elif att_u in ("DATA_ERROR", "ERRORS", "DATA_ERRORS", "FETCH_ERROR", "FAILED"):
            filtered_rows = [r for r in filtered_rows if r["status"] == "DATA_ERROR"]
        elif att_u in ("ALL_ATTENDED", "PARTICIPATED"):
            filtered_rows = [r for r in filtered_rows if r["status"] in ("PUBLIC", "VIRTUAL")]
        else:
            filtered_rows = [r for r in filtered_rows if r["status"] == att_u]

    # Re-index s_no for filtered rows
    for i, r in enumerate(filtered_rows, start=1):
        r["s_no"] = i

    # 4. SECTION 14 AUTOMATED RECONCILIATION & VALIDATION GATEKEEPER
    sum_dept_totals = sum(d["total"] for d in dept_stats_map.values())
    sum_year_totals = sum(y["total"] for y in year_stats_map.values())
    sum_status_totals = sum(status_counts.values())

    # Set Intersection & Disjointness Check (Section 14)
    cat_public = set(r["student_id"] for r in canonical_rows if r["status"] == "PUBLIC")
    cat_virtual = set(r["student_id"] for r in canonical_rows if r["status"] == "VIRTUAL")
    cat_not_att = set(r["student_id"] for r in canonical_rows if r["status"] == "NOT_ATTENDED")
    cat_error = set(r["student_id"] for r in canonical_rows if r["status"] == "DATA_ERROR")

    disjoint_passed = (
        cat_public.isdisjoint(cat_virtual) and
        cat_public.isdisjoint(cat_not_att) and
        cat_public.isdisjoint(cat_error) and
        cat_virtual.isdisjoint(cat_not_att) and
        cat_virtual.isdisjoint(cat_error) and
        cat_not_att.isdisjoint(cat_error)
    )

    reconciliation_passed = (
        sum_dept_totals == total_master_count and
        sum_year_totals == total_master_count and
        sum_status_totals == total_master_count and
        len(canonical_rows) == total_master_count and
        disjoint_passed
    )

    if not reconciliation_passed:
        logger.error(
            f"[RECONCILIATION FAILURE] Master: {total_master_count} | DeptSum: {sum_dept_totals} | "
            f"YearSum: {sum_year_totals} | StatusSum: {sum_status_totals} | Disjoint: {disjoint_passed}"
        )
        raise ValueError(
            f"CANONICAL CONTEST ENGINE INTEGRITY ASSERTION FAILED: "
            f"Master Count ({total_master_count}) != Status Sum ({sum_status_totals}) or Category Overlap Detected."
        )

    # 5. Global & Filtered Scope Metrics
    is_filtered = bool((dept and dept != "ALL") or (year and year != "ALL") or (attendance and attendance != "ALL"))

    if is_filtered:
        scope_total = len(filtered_rows)
        scope_public = sum(1 for r in filtered_rows if r.get("status") == "PUBLIC")
        scope_virtual = sum(1 for r in filtered_rows if r.get("status") == "VIRTUAL")
        scope_not_att = sum(1 for r in filtered_rows if r.get("status") == "NOT_ATTENDED")
        scope_errors = sum(1 for r in filtered_rows if r.get("status") == "DATA_ERROR")
        scope_part_pct = round(((scope_public + scope_virtual) / scope_total * 100), 2) if scope_total > 0 else 0.0

        scope_q4 = sum(1 for r in filtered_rows if (r.get("total_solved") or 0) >= 4 and r.get("status") in ("PUBLIC", "VIRTUAL"))
        scope_q3 = sum(1 for r in filtered_rows if (r.get("total_solved") or 0) == 3 and r.get("status") in ("PUBLIC", "VIRTUAL"))
        scope_q2 = sum(1 for r in filtered_rows if (r.get("total_solved") or 0) == 2 and r.get("status") in ("PUBLIC", "VIRTUAL"))
        scope_q1 = sum(1 for r in filtered_rows if (r.get("total_solved") or 0) == 1 and r.get("status") in ("PUBLIC", "VIRTUAL"))

        q1_scope_solved = sum(1 for r in filtered_rows if r.get("q1") == 1)
        q2_scope_solved = sum(1 for r in filtered_rows if r.get("q2") == 1)
        q3_scope_solved = sum(1 for r in filtered_rows if r.get("q3") == 1)
        q4_scope_solved = sum(1 for r in filtered_rows if r.get("q4") == 1)
        total_scope_solved = q1_scope_solved + q2_scope_solved + q3_scope_solved + q4_scope_solved
        avg_scope_solved = round(total_scope_solved / max(1, scope_public + scope_virtual), 2) if (scope_public + scope_virtual) > 0 else 0.0

        scope_virtual4 = sum(1 for r in filtered_rows if (r.get("total_solved") or 0) >= 4 and r.get("status") == "VIRTUAL")
        scope_virtual3 = sum(1 for r in filtered_rows if (r.get("total_solved") or 0) == 3 and r.get("status") == "VIRTUAL")
        scope_virtual2 = sum(1 for r in filtered_rows if (r.get("total_solved") or 0) == 2 and r.get("status") == "VIRTUAL")
        scope_virtual1 = sum(1 for r in filtered_rows if (r.get("total_solved") or 0) == 1 and r.get("status") == "VIRTUAL")

        scope_global_rank_below_20k = 0
        scope_contest_rank_below_5k = 0
        for r in filtered_rows:
            gr = r.get("global_rank") or r.get("contest_global_rank") or r.get("profile_rank")
            if gr not in (None, "—", "", "Unrated", "-"):
                try:
                    gr_int = int(str(gr).replace("#", "").replace(",", "").strip())
                    if 0 < gr_int < 20000:
                        scope_global_rank_below_20k += 1
                except (ValueError, TypeError):
                    pass
            if r.get("status") in ("PUBLIC", "VIRTUAL"):
                cr = r.get("contest_rank") or r.get("rank")
                if cr not in (None, "—", "", "Unrated", "-"):
                    try:
                        cr_int = int(str(cr).replace("#", "").replace(",", "").strip())
                        if 0 < cr_int < 5000:
                            scope_contest_rank_below_5k += 1
                    except (ValueError, TypeError):
                        pass

        top_performers_scope = [
            r for r in filtered_rows
            if r.get("status") in ("PUBLIC", "VIRTUAL") and (r.get("total_solved") or 0) > 0
        ]
        top_performers_scope.sort(key=lambda x: (
            -(x.get("total_solved") or 0),
            (int(x.get("rank")) if x.get("rank") not in (None, "—", "") else (int(x.get("contest_rank")) if x.get("contest_rank") not in (None, "—", "") else 999999))
        ))
        top_performers = top_performers_scope[:3]

        is_provisional = session_obj.status in ("LIVE", "SCHEDULED", "FINALIZING", "ACTIVE")

        metrics = {
            "totalStudents": scope_total,
            "totalCount": scope_total,
            "officialAttended": scope_public,
            "actual": scope_public,
            "public": scope_public,
            "virtualAttended": scope_virtual,
            "virtual": scope_virtual,
            "notAttended": scope_not_att,
            "pending": 0,
            "errors": scope_errors,
            "totalErrors": scope_errors,
            "dataErrors": scope_errors,
            "conflict": 0,
            "sourceError": scope_errors,
            "notVerified": 0,
            "notVerifiedFinal": 0,
            "participationPercentage": scope_part_pct,
            "participation_pct": scope_part_pct,
            "isProvisional": is_provisional,
            "participationLabel": "Provisional Participation" if is_provisional else "Finalized Participation",
            "q4Count": scope_q4,
            "q3Count": scope_q3,
            "q2Count": scope_q2,
            "q1Count": scope_q1,
            "questionProgress": {
                "q1": q1_scope_solved,
                "q2": q2_scope_solved,
                "q3": q3_scope_solved,
                "q4": q4_scope_solved,
                "totalSolved": total_scope_solved,
                "avgSolved": avg_scope_solved
            },
            "virtual4Solved": scope_virtual4,
            "virtual3Solved": scope_virtual3,
            "virtual2Solved": scope_virtual2,
            "virtual1Solved": scope_virtual1,
            "rankBelow20000": scope_global_rank_below_20k,
            "ranking_below_20000": scope_global_rank_below_20k,
            "rankBelow5000": scope_contest_rank_below_5k,
            "contest_rank_below_5000": scope_contest_rank_below_5k,
            "topPerformers": top_performers,
            "reconciliationPassed": reconciliation_passed,
            "last_synced": format_ist(session_obj.last_synced, "%d %b %Y, %I:%M %p IST") if getattr(session_obj, "last_synced", None) else None  # type: ignore
        }
    else:
        public_cnt = status_counts["PUBLIC"]
        virtual_cnt = status_counts["VIRTUAL"]
        not_att_cnt = status_counts["NOT_ATTENDED"]
        data_error_cnt = status_counts["DATA_ERROR"]

        part_pct = round(((public_cnt + virtual_cnt) / total_master_count * 100), 2) if total_master_count > 0 else 0.0

        q1_total_solved = sum(1 for r in canonical_rows if r.get("q1") == 1)
        q2_total_solved = sum(1 for r in canonical_rows if r.get("q2") == 1)
        q3_total_solved = sum(1 for r in canonical_rows if r.get("q3") == 1)
        q4_total_solved = sum(1 for r in canonical_rows if r.get("q4") == 1)
        total_questions_solved = q1_total_solved + q2_total_solved + q3_total_solved + q4_total_solved
        avg_questions_solved = round(total_questions_solved / max(1, public_cnt + virtual_cnt), 2) if (public_cnt + virtual_cnt) > 0 else 0.0

        virtual4_all = sum(1 for r in canonical_rows if (r.get("total_solved") or 0) >= 4 and r.get("status") == "VIRTUAL")
        virtual3_all = sum(1 for r in canonical_rows if (r.get("total_solved") or 0) == 3 and r.get("status") == "VIRTUAL")
        virtual2_all = sum(1 for r in canonical_rows if (r.get("total_solved") or 0) == 2 and r.get("status") == "VIRTUAL")
        virtual1_all = sum(1 for r in canonical_rows if (r.get("total_solved") or 0) == 1 and r.get("status") == "VIRTUAL")

        global_rank_below_20k_all = 0
        contest_rank_below_5k_all = 0
        for r in canonical_rows:
            gr = r.get("global_rank") or r.get("contest_global_rank") or r.get("profile_rank")
            if gr not in (None, "—", "", "Unrated", "-"):
                try:
                    gr_int = int(str(gr).replace("#", "").replace(",", "").strip())
                    if 0 < gr_int < 20000:
                        global_rank_below_20k_all += 1
                except (ValueError, TypeError):
                    pass
            if r.get("status") in ("PUBLIC", "VIRTUAL"):
                cr = r.get("contest_rank") or r.get("rank")
                if cr not in (None, "—", "", "Unrated", "-"):
                    try:
                        cr_int = int(str(cr).replace("#", "").replace(",", "").strip())
                        if 0 < cr_int < 5000:
                            contest_rank_below_5k_all += 1
                    except (ValueError, TypeError):
                        pass

        top_performers_all = [
            r for r in canonical_rows
            if r.get("status") in ("PUBLIC", "VIRTUAL") and (r.get("total_solved") or 0) > 0
        ]
        top_performers_all.sort(key=lambda x: (
            -(x.get("total_solved") or 0),
            (int(x.get("rank")) if x.get("rank") not in (None, "—", "") else (int(x.get("contest_rank")) if x.get("contest_rank") not in (None, "—", "") else 999999))
        ))
        top_performers_global = top_performers_all[:3]

        is_provisional = session_obj.status in ("LIVE", "SCHEDULED", "FINALIZING", "ACTIVE")

        metrics = {
            "totalStudents": total_master_count,
            "totalCount": total_master_count,
            "officialAttended": public_cnt,
            "actual": public_cnt,
            "public": public_cnt,
            "virtualAttended": virtual_cnt,
            "virtual": virtual_cnt,
            "notAttended": not_att_cnt,
            "pending": 0,
            "errors": data_error_cnt,
            "totalErrors": data_error_cnt,
            "dataErrors": data_error_cnt,
            "conflict": 0,
            "sourceError": data_error_cnt,
            "notVerified": 0,
            "notVerifiedFinal": 0,
            "participationPercentage": part_pct,
            "participation_pct": part_pct,
            "isProvisional": is_provisional,
            "participationLabel": "Provisional Participation" if is_provisional else "Finalized Participation",
            "q4Count": q4_all,
            "q3Count": q3_all,
            "q2Count": q2_all,
            "q1Count": q1_all,
            "questionProgress": {
                "q1": q1_total_solved,
                "q2": q2_total_solved,
                "q3": q3_total_solved,
                "q4": q4_total_solved,
                "totalSolved": total_questions_solved,
                "avgSolved": avg_questions_solved
            },
            "virtual4Solved": virtual4_all,
            "virtual3Solved": virtual3_all,
            "virtual2Solved": virtual2_all,
            "virtual1Solved": virtual1_all,
            "rankBelow20000": global_rank_below_20k_all,
            "ranking_below_20000": global_rank_below_20k_all,
            "rankBelow5000": contest_rank_below_5k_all,
            "contest_rank_below_5000": contest_rank_below_5k_all,
            "topPerformers": top_performers_global,
            "reconciliationPassed": reconciliation_passed,
            "last_synced": format_ist(session_obj.last_synced, "%d %b %Y, %I:%M %p IST") if getattr(session_obj, "last_synced", None) else None  # type: ignore
        }

    # Department and Year percentages
    for d in dept_stats_map.values():
        d["participation_pct"] = round(((d["public"] + d["virtual"]) / d["total"] * 100), 2) if d["total"] > 0 else 0.0
    for y in year_stats_map.values():
        y["participation_pct"] = round(((y["public"] + y["virtual"]) / y["total"] * 100), 2) if y["total"] > 0 else 0.0

    scoped_dept_stats, scoped_year_stats = (
        (dept_stats_map, year_stats_map)
        if not ((dept and dept != "ALL") or (year and year != "ALL"))
        else _aggregate_scoped_dept_year_stats(dept_year_rows, dept_stats_map)
    )
    result_payload = {
        "sessionId": session_id,
        "contestId": session_obj.contest_id,
        "contestName": session_obj.contest_name,
        "sessionDate": session_obj.session_date,
        "status": session_obj.status,
        "isLive": session_obj.status == "LIVE",
        "isScheduled": session_obj.status == "SCHEDULED",
        "isFinalized": session_obj.status == "FINALIZED",
        "generatedAtIST": format_ist_datetime(now_ist()),
        "rows": filtered_rows,
        "all_rows": canonical_rows,
        "metrics": metrics,
        "statusCounts": status_counts,
        "departmentStats": dept_stats_map,
        "yearStats": year_stats_map,
        "scopedDepartmentStats": scoped_dept_stats,
        "scopedYearStats": scoped_year_stats,
        "dataQualityIssues": data_quality_issues,
        "reconciliation": {
            "passed": reconciliation_passed,
            "masterCount": total_master_count,
            "deptSum": sum_dept_totals,
            "yearSum": sum_year_totals,
            "statusSum": sum_status_totals
        }
    }

    return result_payload

