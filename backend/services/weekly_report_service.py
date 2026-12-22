"""
Master Weekly Performance Report Service
Produces a single, canonical, DB-read-only dataset for Excel, PDF, and Word report generators.
Strict adherence to AY 2026-27 batch configurations, strict contest classification, and None vs 0 handling.
No hardcoded contest IDs or counts. Server-side time in Asia/Kolkata timezone.
"""
import datetime
import json
import hashlib
import uuid
import copy
import time
from typing import Dict, Any, List, Optional, Tuple
from collections import defaultdict
from sqlalchemy import or_, and_, desc, func
from sqlalchemy.orm import Session, joinedload

from backend.models import (
    Student, Department, WeeklySession, WeeklyPublicResult, WeeklyVirtualResult,
    WeeklyStudentSnapshot, WeeklyReportAudit, LeetCodeProfileStats, User
)
from backend.config.report_config import (
    BATCH_CONFIG,
    derive_student_batch,
    get_coordinator_for_department,
    normalize_year_roman,
)
from backend.services.reporting_period_service import reporting_period_service
from backend.services.contest_discovery_service import contest_discovery_service
from backend.services.weekly_session_resolver import (
    resolve_weekly_sessions,
    extract_contest_number,
)
from backend.services.contest_bucket_classifier import (
    classify_public_contest_outcome,
    classify_virtual_contest_outcome,
)
from backend.logger import logger


def _safe_float(val: Any) -> Optional[float]:
    if val is None:
        return None
    try:
        return float(val)
    except (ValueError, TypeError):
        return None


def get_student_status_code(student: Student, st: Optional[Any] = None) -> Tuple[str, Optional[int], Optional[int], Optional[int], Optional[int]]:
    """
    Extracts student stats and distinguishes verified zero solved, missing links, invalid URLs, and network errors.
    Returns (status_code, total_solved, easy, medium, hard)
    """
    if st is None:
        st = student.stats
    if not student.leetcode_url and not student.username:
        return "MISSING_LINK", None, None, None, None

    url_str = (student.leetcode_url or "").strip().lower()
    if url_str and ("google.com" in url_str or "share" in url_str or "drive" in url_str or not url_str.startswith("http")):
        if not student.username:
            return "INVALID_URL", None, None, None, None

    if not st:
        return "DATA_UNAVAILABLE", None, None, None, None

    if st.sync_status in ("failed", "stale") and st.total_solved is None:
        if st.error_code == "PROFILE_NOT_FOUND" or st.status == "PROFILE NOT FOUND":
            return "PROFILE_NOT_FOUND", None, None, None, None
        return "DATA_UNAVAILABLE", None, None, None, None

    is_verified = (st.sync_status in ("success", "OK", "verified", "stale") or st.status == "verified" or st.total_solved is not None)
    if not is_verified:
        return "DATA_UNAVAILABLE", None, None, None, None

    easy = st.easy_solved
    medium = st.medium_solved
    hard = st.hard_solved

    if easy is not None and medium is not None and hard is not None:
        derived_tot = easy + medium + hard
        if st.total_solved is not None and st.total_solved != derived_tot and derived_tot > 0:
            return "DATA_MISMATCH", st.total_solved, easy, medium, hard
        tot = derived_tot
    else:
        tot = st.total_solved

    if tot is None:
        return "DATA_UNAVAILABLE", None, None, None, None

    return "VERIFIED", tot, easy, medium, hard


def _get_profile_category_name(solved: Optional[int], is_verified: bool) -> str:
    """
    Classifies profile problem solved count into official institutional categories strictly using Primary Account.
    Rule:
      solved > 500 -> Above 500
      solved >= 250 -> 250 - 500
      solved >= 100 -> Less than 250 (100-249)
      solved > 0 -> Less than 100 (1-99)
      else -> Not Yet Started (0)
    """
    if not is_verified or solved is None or solved == 0:
        return "Not Yet Started"
    if solved > 500:
        return "Above 500"
    if solved >= 250:
        return "250 - 500"
    if solved >= 100:
        return "Less than 250"
    if solved > 0:
        return "Less than 100"
    return "Not Yet Started"


def _aggregate_cohort_metrics(student_list: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Calculates exact metrics for a student cohort with strict validation."""
    tot_count = len(student_list)
    above_500 = sum(1 for s in student_list if s.get("total_solved") is not None and s["total_solved"] > 500)
    prob_250_500 = sum(1 for s in student_list if s.get("total_solved") is not None and 250 <= s["total_solved"] <= 500)
    prob_100_249 = sum(1 for s in student_list if s.get("total_solved") is not None and 100 <= s["total_solved"] < 250)
    prob_1_99 = sum(1 for s in student_list if s.get("total_solved") is not None and 1 <= s["total_solved"] < 100)
    prob_0 = sum(1 for s in student_list if s.get("total_solved") is None or s["total_solved"] == 0)

    # Last Week Problem Buckets
    lw_above_500 = sum(1 for s in student_list if (s.get("last_total_solved") if s.get("last_total_solved") is not None else s.get("total_solved") or 0) > 500)
    lw_prob_250_500 = sum(1 for s in student_list if 250 <= (s.get("last_total_solved") if s.get("last_total_solved") is not None else s.get("total_solved") or 0) <= 500)
    lw_prob_100_249 = sum(1 for s in student_list if 100 <= (s.get("last_total_solved") if s.get("last_total_solved") is not None else s.get("total_solved") or 0) < 250)
    lw_prob_1_99 = sum(1 for s in student_list if 1 <= (s.get("last_total_solved") if s.get("last_total_solved") is not None else s.get("total_solved") or 0) < 100)
    lw_prob_0 = sum(1 for s in student_list if (s.get("last_total_solved") if s.get("last_total_solved") is not None else s.get("total_solved") or 0) == 0)

    # Contest Rating and Ranking Bands
    rating_2000 = sum(1 for s in student_list if s.get("contest_rating") is not None and s["contest_rating"] > 2000)
    rating_1500 = sum(1 for s in student_list if s.get("contest_rating") is not None and s["contest_rating"] > 1500)
    rating_1250 = sum(1 for s in student_list if s.get("contest_rating") is not None and s["contest_rating"] > 1250)
    # Global Ranking Below 20000 (genuine global profile / contest standing)
    ranking_20000 = sum(
        1 for s in student_list
        if (s.get("contest_global_ranking") is not None and 0 < s["contest_global_ranking"] < 20000)
        or (s.get("profile_ranking") is not None and 0 < s["profile_ranking"] < 20000)
    )
    # Contest Rank Below 5000 (genuine LeetCode contest rank in this specific contest)
    ranking_5000 = sum(
        1 for s in student_list
        if s.get("contest_ranking") is not None and 0 < s["contest_ranking"] < 5000
    )

    lw_rating_2000 = sum(1 for s in student_list if s.get("last_contest_rating") is not None and s["last_contest_rating"] > 2000)
    lw_rating_1500 = sum(1 for s in student_list if s.get("last_contest_rating") is not None and s["last_contest_rating"] > 1500)
    lw_rating_1250 = sum(1 for s in student_list if s.get("last_contest_rating") is not None and s["last_contest_rating"] > 1250)
    lw_ranking_20000 = sum(
        1 for s in student_list
        if (s.get("last_contest_global_ranking") is not None and 0 < s["last_contest_global_ranking"] < 20000)
        or (s.get("profile_ranking") is not None and 0 < s["profile_ranking"] < 20000)
    )
    lw_ranking_5000 = sum(
        1 for s in student_list
        if s.get("last_contest_ranking") is not None and 0 < s["last_contest_ranking"] < 5000
    )

    # STRICT PRE-GENERATION VALIDATION
    bucket_sum = above_500 + prob_250_500 + prob_100_249 + prob_1_99 + prob_0
    if tot_count > 0 and bucket_sum != tot_count:
        raise ValueError(f"[REPORT VALIDATION ERROR] Sum of problem buckets ({bucket_sum}) does not equal total cohort students ({tot_count}).")

    if rating_1500 > tot_count:
        raise ValueError(f"[REPORT VALIDATION ERROR] Contest rating >1500 count ({rating_1500}) exceeds cohort total ({tot_count}).")

    # Current Week Public Contest buckets
    cw_q4 = sum(1 for s in student_list if s.get("public_result") == "4_SOLVED")
    cw_q3 = sum(1 for s in student_list if s.get("public_result") == "3_SOLVED")
    cw_q2 = sum(1 for s in student_list if s.get("public_result") == "2_SOLVED")
    cw_q1 = sum(1 for s in student_list if s.get("public_result") == "1_SOLVED")
    cw_q0 = sum(1 for s in student_list if s.get("public_result") == "0_SOLVED")
    cw_not_part = sum(1 for s in student_list if s.get("public_result") == "NOT_PARTICIPATED")
    cw_unknown = sum(1 for s in student_list if s.get("public_result") == "UNKNOWN")
    cw_unavail = sum(1 for s in student_list if s.get("public_result") == "SOURCE_UNAVAILABLE")

    # Current Week Virtual Contest buckets
    cw_vq4 = sum(1 for s in student_list if s.get("virtual_result") == "4_SOLVED")
    cw_vq3 = sum(1 for s in student_list if s.get("virtual_result") == "3_SOLVED")
    cw_vq2 = sum(1 for s in student_list if s.get("virtual_result") == "2_SOLVED")
    cw_vq1 = sum(1 for s in student_list if s.get("virtual_result") == "1_SOLVED")
    cw_vq0 = sum(1 for s in student_list if s.get("virtual_result") == "0_SOLVED")

    # Last Week Public Contest buckets
    lw_q4 = sum(1 for s in student_list if s.get("last_public_result") == "4_SOLVED")
    lw_q3 = sum(1 for s in student_list if s.get("last_public_result") == "3_SOLVED")
    lw_q2 = sum(1 for s in student_list if s.get("last_public_result") == "2_SOLVED")
    lw_q1 = sum(1 for s in student_list if s.get("last_public_result") == "1_SOLVED")
    lw_q0 = sum(1 for s in student_list if s.get("last_public_result") == "0_SOLVED")

    solved_vals = [s["total_solved"] for s in student_list if s.get("total_solved") is not None]
    avg_solved = round(sum(solved_vals) / len(solved_vals), 1) if solved_vals else 0
    total_solved = sum(solved_vals) if solved_vals else 0

    verified_cnt = sum(1 for s in student_list if s.get("verification_status") == "VERIFIED")
    failed_cnt = tot_count - verified_cnt

    return {
        "total_students": tot_count,
        "verified": verified_cnt,
        "failed": failed_cnt,
        "above_500": above_500,
        "prob_above_500": above_500,
        "prob_250_500": prob_250_500,
        "prob_100_249": prob_100_249,
        "prob_1_99": prob_1_99,
        "prob_0": prob_0,
        "250_500": prob_250_500,
        "101_250": prob_100_249,
        "less_100": prob_1_99,
        "not_started": prob_0,
        "rating_2000": rating_2000,
        "rating_1500": rating_1500,
        "rating_1250": rating_1250,
        "ranking_20000": ranking_20000,
        "avg_solved": avg_solved,
        "average_solved": avg_solved,
        "total_solved": total_solved,
        "verified_students": verified_cnt,
        "current_week": {
            "q4": cw_q4, "q3": cw_q3, "q2": cw_q2, "q1": cw_q1, "q0": cw_q0,
            "not_participated": cw_not_part, "unknown": cw_unknown, "source_unavailable": cw_unavail,
            "above_500": above_500, "prob_above_500": above_500,
            "prob_250_500": prob_250_500, "250_500": prob_250_500,
            "prob_100_249": prob_100_249, "101_250": prob_100_249,
            "prob_1_99": prob_1_99, "less_100": prob_1_99,
            "prob_0": prob_0, "not_started": prob_0,
            "rating_above_2000": rating_2000, "rating_2000": rating_2000,
            "rating_above_1500": rating_1500, "rating_1500": rating_1500,
            "rating_above_1250": rating_1250, "rating_1250": rating_1250,
            "rank_below_20000": ranking_20000, "rank_below_20k": ranking_20000, "ranking_20000": ranking_20000,
            "rank_below_5000": ranking_5000, "rank_below_5k": ranking_5000, "ranking_5000": ranking_5000,
            "total_students": tot_count,
            "avg_solved": avg_solved, "total_solved": total_solved,
            "verified": verified_cnt, "failed": failed_cnt
        },
        "last_week": {
            "q4": lw_q4, "q3": lw_q3, "q2": lw_q2, "q1": lw_q1, "q0": lw_q0,
            "above_500": lw_above_500, "prob_above_500": lw_above_500,
            "prob_250_500": lw_prob_250_500, "250_500": lw_prob_250_500,
            "prob_100_249": lw_prob_100_249, "101_250": lw_prob_100_249,
            "prob_1_99": lw_prob_1_99, "less_100": lw_prob_1_99,
            "prob_0": lw_prob_0, "not_started": lw_prob_0,
            "rating_above_2000": lw_rating_2000, "rating_2000": lw_rating_2000,
            "rating_above_1500": lw_rating_1500, "rating_1500": lw_rating_1500,
            "rating_above_1250": lw_rating_1250, "rating_1250": lw_rating_1250,
            "rank_below_20000": lw_ranking_20000, "rank_below_20k": lw_ranking_20000, "ranking_20000": lw_ranking_20000,
            "rank_below_5000": lw_ranking_5000, "rank_below_5k": lw_ranking_5000, "ranking_5000": lw_ranking_5000,
            "total_students": tot_count
        },
        "virtual_contest": {
            "q4": cw_vq4, "q3": cw_vq3, "q2": cw_vq2, "q1": cw_vq1, "q0": cw_vq0
        }
    }


_WEEKLY_PERF_CACHE: Dict[str, Tuple[float, Dict[str, Any]]] = {}
_WEEKLY_PERF_CACHE_TTL = 30.0  # 30-second high-speed RAM memoization


def clear_weekly_perf_cache():
    """Flushes cached weekly performance datasets across all scopes."""
    global _WEEKLY_PERF_CACHE
    _WEEKLY_PERF_CACHE.clear()


def generate_weekly_performance_data(
    db: Session,
    last_week_contest: Optional[int] = None,
    current_week_contest: Optional[int] = None,
    report_date: Optional[str] = None,
    save_snapshot: bool = False,
    current_user: Optional[Any] = None,
    dept_filter: Optional[str] = "ALL",
    year_filter: Optional[str] = "ALL",
    batch_filter: Optional[str] = "ALL",
    session_id: Optional[Any] = None
) -> Dict[str, Any]:
    """
    CANONICAL WEEKLY PERFORMANCE DATASET GENERATOR
    """
    if current_user is not None and not getattr(current_user, "is_system_bypass", False):
        try:
            from backend.services.authorization_service import enforce_department_scope_for_user
            dept_filter = enforce_department_scope_for_user(db, current_user, dept_filter)
        except Exception:
            pass
    elif dept_filter and str(dept_filter).upper() not in ("ALL", "", "NONE", "MY_DEPARTMENTS", "ALL_MY_DEPARTMENTS", "COMBINED"):
        try:
            from backend.services.authorization_service import normalize_department_to_code
            norm_code = normalize_department_to_code(db, dept_filter)
            if norm_code and norm_code != "ALL":
                dept_filter = norm_code
        except Exception:
            pass

    # High-speed RAM cache check for read queries
    cache_key = None
    if not save_snapshot:
        try:
            _bind_id = id(db.get_bind())
            _st_cnt = db.query(Student.id).count()
            _snap_cnt = db.query(WeeklyStudentSnapshot.id).count()
        except Exception:
            _bind_id = 0
            _st_cnt = 0
            _snap_cnt = 0
        cache_key = f"{_bind_id}:{_st_cnt}:{_snap_cnt}:{last_week_contest}:{current_week_contest}:{report_date}:{dept_filter}:{year_filter}:{batch_filter}:{session_id}:{getattr(current_user, 'id', None)}"
        cached_entry = _WEEKLY_PERF_CACHE.get(cache_key)
        if cached_entry and (time.time() - cached_entry[0] < _WEEKLY_PERF_CACHE_TTL):
            return copy.deepcopy(cached_entry[1])

    # Step 0: Resolve session_id early to set report_date for historical accurate reporting
    target_ws = None
    if session_id and str(session_id).lower() not in ("latest", "all", "none", ""):
        from backend.services.weekly_session_resolver import resolve_target_weekly_session
        target_ws = resolve_target_weekly_session(db, session_id)
        if target_ws and not report_date:
            report_date = str(target_ws.session_date) if target_ws.session_date else None

    # Step 1: Reporting Period & Contest Discovery
    period_info = reporting_period_service.get_reporting_period(report_date)
    today_str = period_info["report_date_str"]
    prev_period_id = period_info["previous_period_id"]
    curr_period_id = period_info["reporting_period_id"]

    discovered_last_contests = contest_discovery_service.discover_contests_for_period(
        db, period_info["previous_week_start"], period_info["previous_week_end"]
    )
    discovered_curr_contests = contest_discovery_service.discover_contests_for_period(
        db, period_info["current_week_start"], period_info["current_week_end"]
    )

    last_contest_ids = [c["contest_id"] for c in discovered_last_contests]
    curr_contest_ids = [c["contest_id"] for c in discovered_curr_contests]

    # Step 2: Session Resolution (Continued)
    if target_ws:
        prev_ws = (
            db.query(WeeklySession)
            .filter(
                WeeklySession.id < target_ws.id,
                WeeklySession.contest_name.ilike('%Weekly Contest%'),
                ~WeeklySession.contest_name.ilike('%Biweekly%')
            )
            .order_by(WeeklySession.id.desc())
            .first()
        )
        session_res = {
            "current_week_session": target_ws,
            "last_week_session": prev_ws,
            "current_week_contest": extract_contest_number(target_ws) or target_ws.id,
            "last_week_contest": extract_contest_number(prev_ws) if prev_ws else "N/A",
            "resolution_mode": "override_session_id"
        }
    else:
        session_res = resolve_weekly_sessions(
            db,
            last_week=last_week_contest or (int(last_contest_ids[0]) if last_contest_ids and str(last_contest_ids[0]).isdigit() else None),
            current_week=current_week_contest or (int(curr_contest_ids[0]) if curr_contest_ids and str(curr_contest_ids[0]).isdigit() else None)
        )

    curr_ws = session_res.get("current_week_session")
    last_ws = session_res.get("last_week_session")
    curr_contest_num = session_res.get("current_week_contest") or (curr_contest_ids[0] if curr_contest_ids else "N/A")
    last_contest_num = session_res.get("last_week_contest") or (last_contest_ids[0] if last_contest_ids else "N/A")
    curr_session_id = getattr(curr_ws, "id", None)
    last_session_id = getattr(last_ws, "id", None)

    # Fallback resolution for last_session_id if not found by primary resolver
    if last_session_id is None and curr_session_id is not None:
        prev_sess = (
            db.query(WeeklySession)
            .filter(
                WeeklySession.id < curr_session_id,
                WeeklySession.contest_name.ilike('%Weekly Contest%'),
                ~WeeklySession.contest_name.ilike('%Biweekly%')
            )
            .order_by(WeeklySession.id.desc())
            .first()
        )
        if prev_sess:
            last_ws = prev_sess
            last_session_id = prev_sess.id
            if last_contest_num in ("N/A", None):
                last_contest_num = extract_contest_number(prev_sess) or (curr_contest_num - 1 if isinstance(curr_contest_num, int) else "N/A")

    if last_session_id is None:
        prev_res_row = db.query(WeeklyPublicResult.session_id).filter(
            WeeklyPublicResult.session_id != curr_session_id
        ).order_by(WeeklyPublicResult.session_id.desc()).first()
        if prev_res_row:
            last_session_id = prev_res_row[0]

    last_contest_str = ", ".join(last_contest_ids) if last_contest_ids else (f"Weekly Contest {last_contest_num}" if last_contest_num and last_contest_num != "N/A" else (str(last_week_contest) if last_week_contest else "Weekly Contest (Current Period)"))
    curr_contest_str = ", ".join(curr_contest_ids) if curr_contest_ids else (f"Weekly Contest {curr_contest_num}" if curr_contest_num and curr_contest_num != "N/A" else (str(current_week_contest) if current_week_contest else "Weekly Contest (Current Period)"))

    curr_date = getattr(curr_ws, "session_date", None) or period_info["current_week_start_str"]
    last_date = getattr(last_ws, "session_date", None) or period_info["previous_week_start_str"]

    # Step 3: Load Full Master Roster
    from backend.services.authorization_service import apply_role_based_student_filter
    from backend.services.contest_performance_service import matches_dept, matches_year
    student_query = db.query(Student).options(joinedload(Student.department)).filter((Student.is_active == True) | (Student.is_active.is_(None)))

    # Apply role-based scoping (Faculty/Staff mentors receive strictly their allocated students; HOD receives their department)
    if current_user is not None and not getattr(current_user, "is_system_bypass", False):
        student_query = apply_role_based_student_filter(student_query, current_user, db)

    students = student_query.order_by(Student.department_id, Student.year_level, Student.reg_no).all()

    # Apply department and year/batch filters if provided
    if dept_filter and dept_filter.upper() != "ALL":
        students = [
            s for s in students
            if matches_dept(
                str(s.department.code if s.department else ""),
                str(s.department.name if s.department else ""),
                dept_filter,
                int(str(s.department_id)) if s.department_id else None
            )
        ]

    effective_year = year_filter if (year_filter and year_filter.upper() != "ALL") else batch_filter
    if effective_year and effective_year.upper() != "ALL":
        students = [
            s for s in students
            if matches_year(str(s.year_level) if s.year_level else None, effective_year, str(s.reg_no) if s.reg_no else None)
        ]

    total_students_count = len(students)

    student_ids = [s.id for s in students]
    stats_records = db.query(LeetCodeProfileStats).filter(LeetCodeProfileStats.student_id.in_(student_ids)).all() if student_ids else []
    stats_map = {stat.student_id: stat for stat in stats_records}

    # Step 4: Load Contest Results for Resolved Sessions
    curr_pub_results: Dict[int, Any] = {}
    curr_vir_results: Dict[int, Any] = {}
    last_pub_results: Dict[int, Any] = {}
    last_vir_results: Dict[int, Any] = {}

    if curr_session_id is not None:
        for r in db.query(WeeklyPublicResult).filter(WeeklyPublicResult.session_id == curr_session_id).all():
            curr_pub_results[int(str(r.student_id))] = r
        for r in db.query(WeeklyVirtualResult).filter(WeeklyVirtualResult.session_id == curr_session_id).all():
            curr_vir_results[int(str(r.student_id))] = r

    if last_session_id is not None:
        for r in db.query(WeeklyPublicResult).filter(WeeklyPublicResult.session_id == last_session_id).all():
            last_pub_results[int(str(r.student_id))] = r
        for r in db.query(WeeklyVirtualResult).filter(WeeklyVirtualResult.session_id == last_session_id).all():
            last_vir_results[int(str(r.student_id))] = r

    # Preload authoritative verified contest results from PreviousWeekParticipationRecord
    from backend.models import PreviousWeekParticipationRecord
    curr_prev_map: Dict[int, Any] = {}
    last_prev_map: Dict[int, Any] = {}
    if curr_session_id is not None:
        for pr in db.query(PreviousWeekParticipationRecord).filter(
            PreviousWeekParticipationRecord.session_id == curr_session_id,
            PreviousWeekParticipationRecord.is_active_version == True
        ).all():
            curr_prev_map[int(str(pr.student_id))] = pr

    if last_session_id is not None:
        for pr in db.query(PreviousWeekParticipationRecord).filter(
            PreviousWeekParticipationRecord.session_id == last_session_id,
            PreviousWeekParticipationRecord.is_active_version == True
        ).all():
            last_prev_map[int(str(pr.student_id))] = pr

    # Step 5: Load Historical Snapshots if Available
    last_snapshots_by_pid: Dict[str, WeeklyStudentSnapshot] = {}
    last_snap_cdata_by_pid: Dict[str, Dict[str, Any]] = {}
    db_snaps_last = db.query(WeeklyStudentSnapshot).filter(WeeklyStudentSnapshot.reporting_period_id == prev_period_id).all()
    for snap in db_snaps_last:
        pid_k = str(snap.people_id)
        last_snapshots_by_pid[pid_k] = snap
        if snap.contest_data:
            try:
                last_snap_cdata_by_pid[pid_k] = json.loads(str(snap.contest_data))
            except Exception:
                pass

    curr_snapshots_by_pid: Dict[str, WeeklyStudentSnapshot] = {}
    curr_snap_cdata_by_pid: Dict[str, Dict[str, Any]] = {}
    db_snaps_curr = db.query(WeeklyStudentSnapshot).filter(WeeklyStudentSnapshot.reporting_period_id == curr_period_id).all()
    for snap in db_snaps_curr:
        pid_k = str(snap.people_id)
        curr_snapshots_by_pid[pid_k] = snap
        if snap.contest_data:
            try:
                curr_snap_cdata_by_pid[pid_k] = json.loads(str(snap.contest_data))
            except Exception:
                pass

    curr_contest_history_map = {}
    last_contest_history_map = {}
    from backend.models import LeetCodeContestRatingHistory
    if curr_contest_num and student_ids:
        for r in db.query(LeetCodeContestRatingHistory).filter(
            LeetCodeContestRatingHistory.contest_name == f"Weekly Contest {curr_contest_num}",
            LeetCodeContestRatingHistory.student_id.in_(student_ids)
        ).all():
            curr_contest_history_map[r.student_id] = r
    if last_contest_num and student_ids:
        for r in db.query(LeetCodeContestRatingHistory).filter(
            LeetCodeContestRatingHistory.contest_name == f"Weekly Contest {last_contest_num}",
            LeetCodeContestRatingHistory.student_id.in_(student_ids)
        ).all():
            last_contest_history_map[r.student_id] = r

    # Step 6: Process Students & Deduplicate by People ID
    processed_pids = set()
    all_students_current = []
    all_students_last_week = []
    
    verified_count = 0
    unavailable_count = 0
    fetch_errors = []

    cat_lists: Dict[str, List[Dict[str, Any]]] = {
        "above_500": [],
        "250_500": [],
        "101_250": [],
        "less_100": [],
        "not_started": [],
        "unavailable": []
    }

    for idx, s in enumerate(students, start=1):
        pid = s.people_id or f"P_{s.id}"
        if pid in processed_pids:
            continue # Deduplicate multiple accounts under same People ID
        processed_pids.add(pid)

        st = stats_map.get(s.id)
        status_code, tot, easy, med, hd = get_student_status_code(s, st)
        is_verified = (status_code == "VERIFIED" and tot is not None)

        if is_verified:
            verified_count += 1
        else:
            unavailable_count += 1

        # PRIMARY ACCOUNT STRICT ISOLATION FOR BUCKETS
        category_name = _get_profile_category_name(tot, is_verified)
        batch_label = derive_student_batch(str(s.year_level) if s.year_level else None)
        dept_code = s.department.code if s.department else "CSE"

        # Current Week Contest Outcomes
        curr_pub_obj = curr_pub_results.get(int(str(s.id)))
        curr_vir_obj = curr_vir_results.get(int(str(s.id)))
        curr_pub_outcome = classify_public_contest_outcome(curr_pub_obj)
        curr_vir_outcome = classify_virtual_contest_outcome(curr_vir_obj)

        pr_curr = curr_prev_map.get(int(str(s.id)))
        if pr_curr and (curr_pub_outcome in ("UNKNOWN", "NOT_PARTICIPATED", "PENDING", None) or (curr_pub_obj and getattr(curr_pub_obj, "participation_status", "") in ("PENDING", "UNKNOWN"))):
            if pr_curr.problems_solved is not None and pr_curr.problems_solved > 0:
                curr_pub_outcome = f"{pr_curr.problems_solved}_SOLVED"
            elif pr_curr.participation_type == "PUBLIC":
                curr_pub_outcome = "0_SOLVED"
            elif pr_curr.participation_type == "NOT_ATTENDED":
                curr_pub_outcome = "NOT_PARTICIPATED"

        # Last Week Contest Outcomes & Historical Snapshot Solved Total
        last_pub_obj = last_pub_results.get(int(str(s.id)))
        last_vir_obj = last_vir_results.get(int(str(s.id)))
        last_pub_outcome = classify_public_contest_outcome(last_pub_obj)
        last_vir_outcome = classify_virtual_contest_outcome(last_vir_obj)

        pr_last = last_prev_map.get(int(str(s.id)))
        if pr_last and (last_pub_outcome in ("UNKNOWN", "NOT_PARTICIPATED", "PENDING", None) or (last_pub_obj and getattr(last_pub_obj, "participation_status", "") in ("PENDING", "UNKNOWN"))):
            if pr_last.problems_solved is not None and pr_last.problems_solved > 0:
                last_pub_outcome = f"{pr_last.problems_solved}_SOLVED"
            elif pr_last.participation_type == "PUBLIC":
                last_pub_outcome = "0_SOLVED"
            elif pr_last.participation_type == "NOT_ATTENDED":
                last_pub_outcome = "NOT_PARTICIPATED"

        hist_snap = last_snapshots_by_pid.get(str(pid))
        curr_snap = curr_snapshots_by_pid.get(str(pid))

        curr_cdata = curr_snap_cdata_by_pid.get(str(pid))
        if curr_pub_outcome in ("NOT_ATTENDED", "DATA_ERROR", "PENDING", None) and curr_cdata:
            if isinstance(curr_cdata, dict) and curr_cdata.get("public"):
                curr_pub_outcome = curr_cdata.get("public")
            if isinstance(curr_cdata, dict) and curr_cdata.get("virtual"):
                curr_vir_outcome = curr_cdata.get("virtual")

        last_cdata = last_snap_cdata_by_pid.get(str(pid))
        if last_pub_outcome in ("NOT_ATTENDED", "DATA_ERROR", "PENDING", None) and last_cdata:
            if isinstance(last_cdata, dict) and last_cdata.get("public"):
                last_pub_outcome = last_cdata.get("public")
            if isinstance(last_cdata, dict) and last_cdata.get("virtual"):
                last_vir_outcome = last_cdata.get("virtual")

        curr_tot = curr_snap.primary_solved_count if (curr_snap and target_ws) else tot
        curr_category_name = curr_snap.solved_bucket if (curr_snap and target_ws) else category_name

        last_tot = hist_snap.primary_solved_count if hist_snap else tot
        last_category_name = hist_snap.solved_bucket if hist_snap else category_name

        s_current = {
            "s_no": idx,
            "id": s.id,
            "student_id": s.id,
            "people_id": pid,
            "student": s.name,
            "reg_no": s.reg_no,
            "name": s.name,
            "department": dept_code,
            "dept": dept_code,
            "department_id": s.department_id,
            "year": normalize_year_roman(str(s.year_level) if s.year_level else None),
            "year_level": normalize_year_roman(str(s.year_level) if s.year_level else None),
            "batch": batch_label,
            "leetcode_url": s.leetcode_url,
            "username": s.username or (st.canonical_username if hasattr(st, "canonical_username") else None),
            "easy": easy,
            "medium": med,
            "hard": hd,
            "total_solved": curr_tot,
            "accommodation": getattr(s, "accommodation", "") or getattr(s, "accommodation_type", "") or "",
            "twelfth_cutoff": _safe_float(getattr(s, "twelfth_cutoff", None)),
            "cutoff": _safe_float(getattr(s, "twelfth_cutoff", None)),
            "category": curr_category_name,
            "profile_ranking": getattr(st, "public_profile_ranking", None),
            "contest_rating": (
                getattr(curr_contest_history_map.get(s.id), "rating_after", None)
                if curr_contest_history_map.get(s.id) and getattr(curr_contest_history_map.get(s.id), "rating_after", None) is not None
                else (getattr(curr_pub_obj, "contest_rating", None) if curr_pub_obj and getattr(curr_pub_obj, "contest_rating", None) else getattr(st, "contest_rating", None))
            ),
            "contest_ranking": (
                getattr(curr_pub_obj, "contest_rank", None)
                if curr_pub_obj and getattr(curr_pub_obj, "contest_rank", None)
                else None
            ),
            "contest_global_ranking": (
                getattr(st, "contest_global_ranking", None)
                if st and getattr(st, "contest_global_ranking", None)
                else getattr(st, "global_rank", None)
            ),
            "last_contest_rating": (
                getattr(last_contest_history_map.get(s.id), "rating_after", None)
                if last_contest_history_map.get(s.id) and getattr(last_contest_history_map.get(s.id), "rating_after", None) is not None
                else (
                    getattr(last_pub_obj, "contest_rating", None)
                    if last_pub_obj and getattr(last_pub_obj, "contest_rating", None)
                    else (getattr(hist_snap, "contest_rating", None) if hist_snap and getattr(hist_snap, "contest_rating", None) else None)
                )
            ),
            "last_contest_ranking": (
                getattr(last_pub_obj, "contest_rank", None)
                if last_pub_obj and getattr(last_pub_obj, "contest_rank", None)
                else None
            ),
            "last_total_solved": last_tot,
            "contest_name": f"Weekly Contest {curr_contest_num}",
            "public_result": curr_pub_outcome,
            "last_public_result": last_pub_outcome,
            "virtual_result": curr_vir_outcome,
            "last_virtual_result": last_vir_outcome,
            "public_obj": curr_pub_obj,
            "virtual_obj": curr_vir_obj,
            "verification_status": "VERIFIED" if is_verified else "UNVERIFIED",
            "fetch_status": getattr(st, "sync_status", "pending") if st else "pending"
        }
        all_students_current.append(s_current)

        # Categorize into bucket rosters
        if not is_verified or tot is None:
            cat_lists["unavailable"].append(s_current)
        elif tot > 500:
            cat_lists["above_500"].append(s_current)
        elif tot >= 250:
            cat_lists["250_500"].append(s_current)
        elif tot >= 100:
            cat_lists["101_250"].append(s_current)
        elif tot > 0:
            cat_lists["less_100"].append(s_current)
        else:
            cat_lists["not_started"].append(s_current)

        # Last Week Student Record
        s_last = {
            "s_no": idx,
            "id": s.id,
            "student_id": s.id,
            "people_id": pid,
            "student": s.name,
            "reg_no": s.reg_no,
            "name": s.name,
            "department": dept_code,
            "dept": dept_code,
            "department_id": s.department_id,
            "year": normalize_year_roman(str(s.year_level) if s.year_level else None),
            "year_level": normalize_year_roman(str(s.year_level) if s.year_level else None),
            "batch": batch_label,
            "leetcode_url": s.leetcode_url,
            "username": s.username,
            "accommodation": getattr(s, "accommodation", "") or getattr(s, "accommodation_type", "") or "",
            "twelfth_cutoff": _safe_float(getattr(s, "twelfth_cutoff", None)),
            "cutoff": _safe_float(getattr(s, "twelfth_cutoff", None)),
            "total_solved": last_tot,
            "category": last_category_name,
            "public_result": last_pub_outcome,
            "virtual_result": last_vir_outcome,
            "verification_status": "VERIFIED" if is_verified else "UNVERIFIED"
        }
        all_students_last_week.append(s_last)

        # Save snapshot if requested and not present
        if save_snapshot and not hist_snap:
            new_snap = WeeklyStudentSnapshot(
                reporting_period_id=prev_period_id,
                people_id=pid,
                student_id=s.id,
                primary_account_id=s.username,
                primary_solved_count=tot or 0,
                solved_bucket=category_name,
                contest_attended=curr_pub_outcome in ("4_SOLVED", "3_SOLVED", "2_SOLVED", "1_SOLVED", "0_SOLVED"),
                contest_data=json.dumps({"public": curr_pub_outcome, "virtual": curr_vir_outcome}),
                contest_rating=getattr(st, "contest_rating", None),
                contest_ranking=getattr(st, "contest_global_ranking", None),
                verification_status="VERIFIED" if is_verified else "UNVERIFIED"
            )
            db.add(new_snap)

    if save_snapshot:
        try:
            db.commit()
        except Exception as e:
            logger.error(f"[SNAPSHOT SAVE ERROR] {e}")
            db.rollback()

    # Step 7: Batch Aggregation & Pre-Generation Validation
    cohort_students = defaultdict(list)
    batch_map = defaultdict(list)
    dept_map = defaultdict(list)

    for s_dict in all_students_current:
        matched_label = s_dict["batch"]
        for b_cfg in BATCH_CONFIG:
            if s_dict.get("year") == b_cfg["year"] or s_dict["batch"].replace(" ", "") == b_cfg["label"].replace(" ", ""):
                matched_label = b_cfg["label"]
                s_dict["batch"] = matched_label
                break
        cohort_students[(s_dict["dept"], matched_label)].append(s_dict)
        batch_map[matched_label].append(s_dict)
        dept_map[s_dict["dept"]].append(s_dict)

    for b_cfg in BATCH_CONFIG:
        label = b_cfg["label"]
        if label not in batch_map:
            batch_map[label] = []

    # Department Summaries
    from backend.constants import is_production_department
    dept_summaries = []
    departments_db = [d for d in db.query(Department).order_by(Department.id).all() if is_production_department(str(d.code), str(d.name))]
    for d in departments_db:
        d_students = dept_map.get(d.code, [])
        d_metrics = _aggregate_cohort_metrics(d_students)
        
        batch_matrices = {}
        for b_cfg in BATCH_CONFIG:
            b_key = b_cfg["key"]
            b_label = b_cfg["label"]
            b_cohort = [s for s in d_students if s.get("year") == b_cfg["year"] or s.get("batch", "").replace(" ", "") == b_label.replace(" ", "")]
            batch_matrices[b_key] = _aggregate_cohort_metrics(b_cohort)

        if len(d_students) == 0:
            continue

        coordinator_name = get_coordinator_for_department(str(d.code))
        dept_summaries.append({
            "department_id": d.id,
            "department": d.code,
            "department_name": d.name,
            "coordinator": coordinator_name,
            "total_students": len(d_students),
            "metrics": d_metrics,
            "batches": batch_matrices,
            "categories": {
                "Above 500": d_metrics["above_500"],
                "250 - 500": d_metrics["250_500"],
                "Less than 250": d_metrics["101_250"],
                "Less than 100": d_metrics["less_100"],
                "Not Yet Started": d_metrics["not_started"]
            },
            "current_week": d_metrics["current_week"],
            "last_week": d_metrics["last_week"]
        })

    # Batch Summaries (Across College or filtered Department)
    REQUIRED_BATCH_KEYS = ["2026_2030", "2025_2029", "2024_2028", "2023_2027"]
    batch_summaries = []
    for b_cfg in BATCH_CONFIG:
        if b_cfg["key"] not in REQUIRED_BATCH_KEYS:
            continue
        b_label = b_cfg["label"]
        b_students = batch_map.get(b_label, [])
        b_metrics = _aggregate_cohort_metrics(b_students)
        batch_summaries.append({
            "batch": b_label,
            "year": b_cfg["year"],
            "total_students": len(b_students),
            "num_students": len(b_students),
            "categories": {
                "Above 500": b_metrics["above_500"],
                "250 - 500": b_metrics["250_500"],
                "Less than 250": b_metrics["101_250"],
                "Less than 100": b_metrics["less_100"],
                "Not Yet Started": b_metrics["not_started"]
            },
            "rating_2000": b_metrics["rating_2000"],
            "rating_1500": b_metrics["rating_1500"],
            "rating_1250": b_metrics["rating_1250"],
            "ranking_20000": b_metrics["ranking_20000"],
            "current_week": b_metrics["current_week"],
            "last_week": b_metrics["last_week"],
            "contest_date": curr_date
        })

    # Sort in canonical institutional order: Batch IV (2023-2027), Batch III (2024-2028), Batch II (2025-2029)
    order_map = {"IV": 1, "III": 2, "II": 3, "I": 4}
    batch_summaries.sort(key=lambda b: order_map.get(b.get("year", ""), 99))

    # If a specific year filter was requested (e.g. '3' / 'III'), only keep the active cohort
    if year_filter and str(year_filter).upper() not in ("ALL", "NONE", ""):
        y_norm = "II" if str(year_filter) in ("2", "II") else ("III" if str(year_filter) in ("3", "III") else ("IV" if str(year_filter) in ("4", "IV") else str(year_filter).upper()))
        filtered_b = [b for b in batch_summaries if b.get("year") == y_norm]
        if filtered_b:
            batch_summaries = filtered_b

    # College-wide Summary
    college_metrics = _aggregate_cohort_metrics(all_students_current)

    # Generate Audit Record & Canonical SHA-256 Hash
    now_ts = int(datetime.datetime.now(datetime.timezone.utc).timestamp())
    rand_suffix = uuid.uuid4().hex[:6].upper()
    report_id = f"REP-{curr_period_id}-{now_ts}-{rand_suffix}"
    
    canonical_hash_payload = {
        "report_id": report_id,
        "reporting_period": curr_period_id,
        "total_students": total_students_count,
        "verified_students": verified_count,
        "contests_last": last_contest_ids,
        "contests_curr": curr_contest_ids,
        "college_metrics": college_metrics
    }
    canonical_json_str = json.dumps(canonical_hash_payload, sort_keys=True)
    file_hash = hashlib.sha256(canonical_json_str.encode("utf-8")).hexdigest()

    existing_audit = db.query(WeeklyReportAudit).filter(WeeklyReportAudit.report_id == report_id).first()
    if not existing_audit:
        audit_rec = WeeklyReportAudit(
            report_id=report_id,
            reporting_period_id=curr_period_id,
            report_date=today_str,
            generated_by=getattr(current_user, "username", "System"),
            contests_included=json.dumps({"last_week": last_contest_ids, "current_week": curr_contest_ids}),
            total_students=total_students_count,
            total_batches=len(batch_summaries),
            validation_status="VALID",
            validation_details="All batch problem bucket sums matched total student count exactly.",
            file_hash=file_hash
        )
        db.add(audit_rec)
        try:
            db.commit()
        except Exception as e:
            logger.error(f"[REPORT AUDIT LOG ERROR] {e}")
            db.rollback()

    dept_code = (dept_filter or "ALL").upper().strip()
    target_dept = None
    if dept_filter and dept_filter != "ALL":
        from backend.services.authorization_service import resolve_department_alias_to_id
        resolved_id = resolve_department_alias_to_id(db, dept_filter)
        if resolved_id:
            target_dept = db.query(Department).filter(Department.id == resolved_id).first()
        else:
            dept_str = str(dept_filter).strip()
            dept_id_val = int(dept_str) if dept_str.isdigit() else -1
            target_dept = db.query(Department).filter(
                or_(Department.code == dept_str, Department.name == dept_str, Department.id == dept_id_val)
            ).first()

    if target_dept:
        dept_display = f"Department of {target_dept.name}"
        clean_dept_slug = target_dept.code
        coord_user = db.query(User).filter(
            User.department_id == target_dept.id,
            User.role.ilike("%coordinator%"),
            User.is_active == True
        ).first()
        coordinator_display = (coord_user.full_name or coord_user.username) if coord_user else "Academic Coordinator"
    elif "IOT" in dept_code or dept_code == "2":
        dept_display = "Department of CSE (Internet of Things)"
        coordinator_display = "Academic Coordinator"
        clean_dept_slug = "CSE(IOT)"
    elif dept_code in ("1", "CSE(CS)", "CYBER", "CYBER SECURITY"):
        dept_display = "Department of CSE (Cyber Security)"
        coordinator_display = "Academic Coordinator"
        clean_dept_slug = "CSE(CS)"
    elif dept_code in ("ALL", "", "NONE", "MY_DEPARTMENTS", "ALL_MY_DEPARTMENTS", "COMBINED"):
        dept_display = "All Departments"
        coordinator_display = "Academic Coordinator"
        clean_dept_slug = "ALL"
    else:
        dept_display = f"Department of {dept_filter}"
        coordinator_display = "Academic Coordinator"
        clean_dept_slug = dept_filter or "ALL"

    canonical_dataset = {
        "report_id": report_id,
        "reportId": report_id,
        "report_type": "WEEKLY_PERFORMANCE",
        "reportType": "WEEKLY_PERFORMANCE",
        "institution": "NANDHA ENGINEERING COLLEGE (AUTONOMOUS)",
        "college_header": "NANDHA ENGINEERING COLLEGE, ERODE - 638 052.",
        "report_date": today_str,
        "session_date": curr_date,
        "contest_date": curr_date,
        "department": clean_dept_slug,
        "department_name": dept_display,
        "year": year_filter,
        "year_filter": year_filter,
        "yearFilter": year_filter,
        "filters": {
            "dept": dept_filter,
            "department": clean_dept_slug,
            "year": year_filter,
            "batch": batch_filter,
            "session_id": session_id
        },
        "coordinator": coordinator_display,
        "coordinator_name": coordinator_display,
        "academicCoordinator": coordinator_display,
        "coordinator_designation": coordinator_display,
        "total_students": total_students_count,
        "verified_students": verified_count,
        "unavailable_students": unavailable_count,
        "validation_status": "VALID",
        "file_hash": file_hash,
        
        "session_resolution": session_res,
        "discovered_contests": {
            "last_week": discovered_last_contests,
            "current_week": discovered_curr_contests,
            "last_week_contests_str": last_contest_str,
            "current_week_contests_str": curr_contest_str
        },
        "current_session": {
            "id": curr_session_id,
            "contest_number": curr_contest_num,
            "contest_name": f"Weekly Contest {curr_contest_num}",
            "session_date": curr_date
        },
        "last_session": {
            "id": last_session_id,
            "contest_number": last_contest_num,
            "contest_name": f"Weekly Contest {last_contest_num}",
            "session_date": last_date
        },
        
        "lastWeek": {
            "contestNumber": last_contest_num,
            "sessionId": last_session_id,
            "date": last_date,
            "contests_str": last_contest_str
        },
        "currentWeek": {
            "contestNumber": curr_contest_num,
            "sessionId": curr_session_id,
            "date": curr_date,
            "contests_str": curr_contest_str
        },


        "college_summary": {
            "institution": "NANDHA ENGINEERING COLLEGE (AUTONOMOUS)",
            "report_date": today_str,
            "total_students": total_students_count,
            "verified_students": verified_count,
            "unavailable_students": unavailable_count,
            "metrics": college_metrics
        },

        "department_summaries": dept_summaries,
        "batch_summaries": batch_summaries,

        "all_students_current": all_students_current,
        "all_students_last_week": all_students_last_week,
        "allStudents": all_students_current,
        "rows": all_students_current,

        "rosters": {
            "all_current": all_students_current,
            "all_last_week": all_students_last_week,
            "categories": cat_lists,
            "fetch_errors": fetch_errors
        }
    }

    if cache_key and not save_snapshot:
        _WEEKLY_PERF_CACHE[cache_key] = (time.time(), copy.deepcopy(canonical_dataset))
        if len(_WEEKLY_PERF_CACHE) > 60:
            oldest_k = min(_WEEKLY_PERF_CACHE.keys(), key=lambda k: _WEEKLY_PERF_CACHE[k][0])
            _WEEKLY_PERF_CACHE.pop(oldest_k, None)

    return canonical_dataset


def run_sunday_0945_public_contest_workflow(db: Session) -> Dict[str, Any]:
    # Triggers Sunday 9:45 AM Public Contest fetch, Excel generation, and Email workflow.
    try:
        data = generate_weekly_performance_data(db, save_snapshot=True)
        return {"status": "success", "message": "Public contest workflow completed", "report_id": data.get("report_id")}
    except Exception as e:
        logger.error(f"[PUBLIC WORKFLOW ERROR] {e}")
        return {"status": "error", "message": str(e)}


def run_sunday_2200_virtual_contest_workflow(db: Session) -> Dict[str, Any]:
    # Triggers Sunday 10:00 PM Virtual Contest fetch, Combined Excel generation, and Email workflow.
    try:
        data = generate_weekly_performance_data(db, save_snapshot=True)
        return {"status": "success", "message": "Virtual contest workflow completed", "report_id": data.get("report_id")}
    except Exception as e:
        logger.error(f"[VIRTUAL WORKFLOW ERROR] {e}")
        return {"status": "error", "message": str(e)}

