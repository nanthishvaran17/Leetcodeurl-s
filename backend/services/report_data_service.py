from typing import List, Any, Optional, Dict
from sqlalchemy.orm import Session, joinedload
from backend.models import Student, Department, Section, ContestParticipation
from backend.services.report_models import StudentRow, ContestRow
from backend.config.report_config import normalize_year_roman
from backend.logger import logger


def get_problem_category(total_solved: Optional[int], is_verified: bool = True) -> str:
    """
    Centralized problem category classification logic per institutional rules:
      - Above 500 (> 500)
      - 250-500 (250 <= x <= 500)
      - 101-250 (101 <= x <= 249)
      - Less than 100 (1 <= x <= 100)
      - Not Yet Started (x == 0)
      - Data Unavailable (x is None or unverified)
    """
    if not is_verified or total_solved is None:
        return "Data Unavailable"
    if total_solved > 500:
        return "Above 500"
    elif total_solved >= 250:
        return "250-500"
    elif total_solved >= 101:
        return "101-250"
    elif total_solved >= 1:
        return "Less than 100"
    elif total_solved == 0:
        return "Not Yet Started"
    return "Data Unavailable"

def resolve_dept_canonical(dept_str: Optional[str]) -> str:
    if not dept_str or dept_str.upper().strip() in ("ALL", ""):
        return "ALL"
    su = dept_str.upper().strip()
    if su.isdigit():
        id_code_map = {
            "1": "CSE(CS)", "2": "CSE(IOT)", "7": "IT", "8": "CSE",
            "9": "AGRI", "10": "AIDS", "11": "EEE", "12": "ECE"
        }
        if su in id_code_map:
            return id_code_map[su]
    dept_map = {
        "CSE(CS)":  ["CSE(CS)", "CYBER SECURITY", "CYBER", "CSE(CYBER", "CSE (CYBER", "(CS)"],
        "CSE(IOT)": ["CSE(IOT)", "IOT", "CSE(IOT", "CSE (IOT", "(IOT)"],
        "AIDS":     ["AIDS", "AI&DS", "AI DS", "ARTIFICIAL INTELLIGENCE"],
        "CSE":      ["CSE", "COMPUTER SCIENCE AND ENGINEERING", "COMPUTER SCIENCE & ENGINEERING"],
        "IT":       ["IT", "INFORMATION TECHNOLOGY"],
        "ECE":      ["ECE", "ELECTRONICS AND COMMUNICATION ENGINEERING", "ELECTRONICS & COMMUNICATION ENGINEERING"],
        "EEE":      ["EEE", "ELECTRICAL AND ELECTRONICS ENGINEERING", "ELECTRICAL & ELECTRONICS ENGINEERING"],
        "MECH":     ["MECH", "MECHANICAL ENGINEERING"],
        "CIVIL":    ["CIVIL", "CIVIL ENGINEERING"],
        "AGRI":     ["AGRI", "AGRICULTURAL ENGINEERING", "AGRICULTURE"],
        "BME":      ["BME", "BIOMEDICAL ENGINEERING"],
    }
    for canonical, aliases in dept_map.items():
        if su == canonical:
            return canonical
        for alias in aliases:
            if su == alias or su.startswith(alias):
                return canonical
    return su

import threading
from backend.services.data_version_service import get_current_data_version

_ROSTER_CACHE: Dict[str, List[Any]] = {}
_ROSTER_CACHE_LOCK = threading.Lock()

_STUDENT_ROWS_CACHE: Dict[str, List[StudentRow]] = {}
_ROWS_CACHE_LOCK = threading.Lock()

def clear_roster_cache():
    with _ROSTER_CACHE_LOCK:
        _ROSTER_CACHE.clear()
    with _ROWS_CACHE_LOCK:
        _STUDENT_ROWS_CACHE.clear()

def fetch_normalized_students(
    db: Session,
    dept_filter: Optional[str] = "ALL",
    year_filter: Optional[str] = "ALL",
    section_filter: Optional[str] = "ALL",
    batch_filter: Optional[str] = "ALL",
    status_filter: Optional[str] = "ALL",
    search_query: Optional[str] = None,
    performance_range: Optional[str] = "ALL",
    current_user: Optional[Any] = None,
    **kwargs
) -> List[StudentRow]:
    """
    Fetches raw student data from database and normalizes all fields into StudentRow objects.
    Applies exact caller filters: Department, Academic Year, Section, Batch, Verification/Contest Status, Search Query.
    Centralized Total Solved calculation: Total Solved = Easy + Medium + Hard.
    """
    from backend.services.authorization_service import apply_role_based_student_filter
    from backend.models import LeetCodeProfileStats
    from backend.services.contest_performance_service import matches_dept, matches_year

    # Resolve aliases from kwargs
    if ("department" in kwargs or "dept" in kwargs) and (dept_filter == "ALL" or not dept_filter):
        dept_filter = kwargs.get("department") or kwargs.get("dept")
    if "year" in kwargs and (year_filter == "ALL" or not year_filter):
        year_filter = kwargs.get("year")
    if ("searchQuery" in kwargs or "search" in kwargs) and not search_query:
        search_query = kwargs.get("searchQuery") or kwargs.get("search")
    if ("status" in kwargs or "attendance" in kwargs) and (status_filter == "ALL" or not status_filter):
        status_filter = kwargs.get("status") or kwargs.get("attendance")
    if "batch" in kwargs and (batch_filter == "ALL" or not batch_filter):
        batch_filter = kwargs.get("batch")
    if "section" in kwargs and (section_filter == "ALL" or not section_filter):
        section_filter = kwargs.get("section")
    
    session_id = kwargs.get("session_id")

    if current_user is not None:
        from backend.services.authorization_service import enforce_department_scope_for_user
        dept_filter = enforce_department_scope_for_user(db, current_user, dept_filter)

    canon_dept = resolve_dept_canonical(dept_filter)
    canon_year = (year_filter or "ALL").upper().strip()
    canon_sec = (section_filter or "ALL").upper().strip()
    canon_batch = (batch_filter or "ALL").upper().strip()
    canon_status = (status_filter or "ALL").upper().strip()
    canon_search = (search_query or "").strip().lower()
    canon_range = (performance_range or "ALL").lower().strip()

    data_ver = get_current_data_version(db)
    u_role = (getattr(current_user, "role", "") or "").lower()
    u_dept = str(getattr(current_user, "department_id", "") or "")
    rows_key = f"st_rows:{data_ver}:{u_role}:{u_dept}:{canon_dept}:{canon_year}:{canon_sec}:{canon_batch}:{canon_status}:{canon_search}:{canon_range}:{session_id}"

    # Cache disabled to prevent DetachedInstanceError with ORM objects
    # with _ROWS_CACHE_LOCK:
    #     if rows_key in _STUDENT_ROWS_CACHE:
    #         return _STUDENT_ROWS_CACHE[rows_key]

    cache_key = f"roster:{data_ver}:{u_role}:{u_dept}"

    raw_students = None
    # with _ROSTER_CACHE_LOCK:
    #     raw_students = _ROSTER_CACHE.get(cache_key)

    if raw_students is None:
        from sqlalchemy.orm import joinedload, selectinload
        query = db.query(Student).options(
            selectinload(Student.stats),
            joinedload(Student.department),
            joinedload(Student.section)
        ).filter((Student.is_active == True) | (Student.is_active.is_(None)))

        if current_user:
            query = apply_role_based_student_filter(query, current_user, db)

        raw_students = query.all()
        from backend.constants import is_test_student_record
        def _get_reg(st_obj):
            return getattr(st_obj, "reg_no", None) or getattr(st_obj, "register_number", None) or ""

        raw_students = [
            s for s in raw_students
            if _get_reg(s) and not is_test_student_record(_get_reg(s), getattr(s, "name", None)) and not (
                _get_reg(s).startswith("7322STU") or
                _get_reg(s).startswith("CONCUR") or
                _get_reg(s).startswith("HARDENING")
            )
        ]
        # with _ROSTER_CACHE_LOCK:
        #     _ROSTER_CACHE[cache_key] = raw_students
    
    canon_dept = resolve_dept_canonical(dept_filter)
    canon_year = (year_filter or "ALL").upper().strip()
    canon_sec = (section_filter or "ALL").upper().strip()
    canon_batch = (batch_filter or "ALL").upper().strip()
    canon_status = (status_filter or "ALL").upper().strip()
    canon_search = (search_query or "").strip().lower()
    canon_range = (performance_range or "ALL").lower().strip()

    # Precompute student attendance counts from WeeklyPublicResult
    pub_att_map = {}
    try:
        from sqlalchemy import func, case
        from backend.models import WeeklyPublicResult
        is_pub_att = (
            (WeeklyPublicResult.participation_status.in_(["PUBLIC_ATTENDED", "ATTENDED", "SOLVED", "PARTICIPATED"])) |
            (WeeklyPublicResult.total_contest_solved > 0) |
            (WeeklyPublicResult.q1 == 1) | (WeeklyPublicResult.q2 == 1) | (WeeklyPublicResult.q3 == 1) | (WeeklyPublicResult.q4 == 1)
        )
        att_recs = db.query(
            WeeklyPublicResult.student_id,
            func.sum(case((is_pub_att, 1), else_=0))
        ).group_by(WeeklyPublicResult.student_id).all()
        for s_id, cnt in att_recs:
            pub_att_map[s_id] = int(cnt or 0)
    except Exception as ex:
        logger.warning(f"[PUB_ATT_NOTE] {ex}")

    # Precompute session-specific results if a session_id is provided, or default to current week session
    session_result_map = {}
    historical_rating_map = {}
    target_ws = None
    try:
        if session_id and str(session_id).lower() not in ("all", "none", "latest"):
            from backend.services.weekly_session_resolver import resolve_target_weekly_session
            target_ws = resolve_target_weekly_session(db, session_id)
        else:
            from backend.services.weekly_session_resolver import resolve_weekly_sessions
            resolved_info = resolve_weekly_sessions(db)
            target_ws = resolved_info.get("current_week_session")
            if not target_ws:
                from backend.models import WeeklySession
                target_ws = db.query(WeeklySession).order_by(WeeklySession.id.desc()).first()

        sess_id_int = target_ws.id if target_ws else (int(session_id) if str(session_id or "").isdigit() else None)
        if sess_id_int:
            from backend.models import WeeklyPublicResult, WeeklyVirtualResult, PreviousWeekParticipationRecord
            pub_recs = db.query(WeeklyPublicResult).filter(WeeklyPublicResult.session_id == sess_id_int).all()
            for pr in pub_recs:
                session_result_map[pr.student_id] = pr
            virt_recs = db.query(WeeklyVirtualResult).filter(WeeklyVirtualResult.session_id == sess_id_int).all()
            for vr in virt_recs:
                if vr.student_id not in session_result_map:
                    session_result_map[vr.student_id] = vr
            # Augment from authoritative PreviousWeekParticipationRecord
            pw_recs = db.query(PreviousWeekParticipationRecord).filter(
                PreviousWeekParticipationRecord.session_id == sess_id_int,
                PreviousWeekParticipationRecord.is_active_version == True
            ).all()
            for pw in pw_recs:
                cur = session_result_map.get(pw.student_id)
                if not cur or getattr(cur, "participation_status", "") in ("PENDING", "UNKNOWN", "DATA_UNAVAILABLE") or (getattr(cur, "total_contest_solved", 0) == 0 and (pw.problems_solved or 0) > 0):
                    session_result_map[pw.student_id] = pw

        if target_ws and target_ws.contest_name:
            from backend.models import LeetCodeContestRatingHistory
            h_rows = db.query(LeetCodeContestRatingHistory).filter(
                LeetCodeContestRatingHistory.contest_name == target_ws.contest_name
            ).all()
            for r in h_rows:
                historical_rating_map[r.student_id] = r
    except Exception as ex:
        logger.warning(f"[SESSION_RESULT_MAP_ERR] {ex}")

    filtered_students = []
    for s in raw_students:
        dept_obj = s.department
        sec_obj = s.section
        st = s.stats
        # 1. Department Filter
        if canon_dept != "ALL":
            s_code = dept_obj.code if dept_obj else ""
            s_name = dept_obj.name if dept_obj else ""
            if not matches_dept(s_code, s_name, dept_filter, getattr(s, "department_id", None)):
                continue

        # 2. Year Filter
        if canon_year != "ALL":
            if not matches_year(getattr(s, "year_level", None), year_filter, getattr(s, "reg_no", None)):
                continue

        # 3. Section Filter
        if canon_sec != "ALL":
            s_sec = str(sec_obj.name if sec_obj else "").upper().strip()
            if s_sec != canon_sec:
                continue

        # 4. Batch Filter
        if canon_batch != "ALL":
            s_batch = str(getattr(s, 'batch', '') or '').upper().strip()
            if canon_batch not in s_batch:
                continue

        # 5. Search Query Filter (Reg No, Name, LeetCode Username, Institutional Email)
        if canon_search:
            name_str = str(s.name or "").lower()
            reg_str = str(s.reg_no or "").lower()
            user_str = str(s.username or "").lower()
            email_str = str(getattr(s, 'institutional_email', '') or '').lower()
            if (canon_search not in name_str and 
                canon_search not in reg_str and 
                canon_search not in user_str and 
                canon_search not in email_str):
                continue

        is_verified = bool(
            (st and (st.sync_status in ("success", "OK", "verified", "stale") or st.status == "verified" or st.total_solved is not None))
            or bool(s.username and str(s.username).strip())
        )
        
        # Calculate cumulative profile solved counts
        easy = st.easy_solved if (st and st.easy_solved is not None) else (0 if is_verified else 0)
        medium = st.medium_solved if (st and st.medium_solved is not None) else (0 if is_verified else 0)
        hard = st.hard_solved if (st and st.hard_solved is not None) else (0 if is_verified else 0)
        lifetime_total = (easy or 0) + (medium or 0) + (hard or 0)
        if st and st.total_solved is not None and st.total_solved > lifetime_total:
            lifetime_total = st.total_solved
        
        total_solved = lifetime_total

        # Session-specific historical contest rating & rank resolution
        sess_rec = session_result_map.get(s.id) if session_result_map else None
        effective_rating = None
        g_rank = None

        if session_id and str(session_id).lower() not in ("all", "none", "latest"):
            h_row = historical_rating_map.get(s.id)
            if h_row:
                if h_row.rating_after is not None:
                    effective_rating = round(float(h_row.rating_after), 1)
                if h_row.contest_rank is not None:
                    g_rank = int(h_row.contest_rank)

        if effective_rating is None and sess_rec and getattr(sess_rec, "contest_rating", None) is not None and float(getattr(sess_rec, "contest_rating", 0) or 0) > 0:
            effective_rating = float(sess_rec.contest_rating)
        if g_rank is None and sess_rec and getattr(sess_rec, "contest_rank", None) is not None and int(getattr(sess_rec, "contest_rank", 0) or 0) > 0:
            g_rank = int(sess_rec.contest_rank)

        # Fallback to current live profile stats ONLY if no specific past session was requested
        if not session_id or str(session_id).lower() in ("all", "none", "latest"):
            if effective_rating is None and st and st.contest_rating is not None and st.contest_rating > 0:
                effective_rating = st.contest_rating
            if g_rank is None and is_verified and st and st.contest_global_ranking and st.contest_global_ranking != 5000001:
                g_rank = st.contest_global_ranking

        att_count = pub_att_map.get(s.id) or (getattr(st, 'attended_contests_count', None) if st else 0) or getattr(s, 'contests_attended', 0) or 0
        from backend.constants import resolve_authentic_contest_rating
        effective_rating = resolve_authentic_contest_rating(
            effective_rating,
            attended_contests=att_count if effective_rating == (getattr(st, "contest_rating", None) if st else None) else None,
            contest_sync_status=getattr(st, "contest_sync_status", None) if st else None,
            status=getattr(st, "status", None) if st else None,
        )

        # 6. Status Filter
        if canon_status != "ALL":
            if canon_status in ("VERIFIED", "COMPLETED") and not is_verified:
                continue
            elif canon_status in ("UNVERIFIED", "PENDING") and is_verified:
                continue
            elif canon_status == "MISSING_USERNAME" and (s.username and str(s.username).strip()):
                continue
            elif canon_status == "DATA_ERROR" and is_verified and s.username:
                continue

        # 7. Performance Range Filter
        if canon_range != "all":
            tot = total_solved or 0
            if canon_range == "500_plus" and tot <= 500: continue
            elif canon_range == "251_500" and not (251 <= tot <= 500): continue
            elif canon_range == "101_250" and not (101 <= tot <= 250): continue
            elif canon_range == "1_100" and not (1 <= tot <= 100): continue
            elif canon_range == "not_started" and tot != 0: continue

        filtered_students.append((s, st, dept_obj, sec_obj, is_verified, easy, medium, hard, total_solved, effective_rating, g_rank, att_count, sess_rec, lifetime_total))

    rows: List[StudentRow] = []
    for idx, (s, st, dept_obj, sec_obj, is_verified, easy, medium, hard, total_solved, effective_rating, g_rank, att_count, sess_rec, lifetime_total) in enumerate(filtered_students, start=1):
        category = get_problem_category(lifetime_total, is_verified)

        sec_id = str(getattr(s, "secondary_leetcode_id", "") or "").strip()
        sec_url = f"https://leetcode.com/u/{sec_id}/" if sec_id else ""
        prim_id = str(getattr(s, "primary_leetcode_id", "") or s.username or "").strip()

        # Session-specific contest solve stats
        q1_val = 0
        q2_val = 0
        q3_val = 0
        q4_val = 0
        c_solved = 0
        if sess_rec:
            q1_val = 1 if (getattr(sess_rec, 'q1', False) or str(getattr(sess_rec, 'q1_display', '')).startswith('1')) else 0
            q2_val = 1 if (getattr(sess_rec, 'q2', False) or str(getattr(sess_rec, 'q2_display', '')).startswith('1')) else 0
            q3_val = 1 if (getattr(sess_rec, 'q3', False) or str(getattr(sess_rec, 'q3_display', '')).startswith('1')) else 0
            q4_val = 1 if (getattr(sess_rec, 'q4', False) or str(getattr(sess_rec, 'q4_display', '')).startswith('1')) else 0
            c_solved = getattr(sess_rec, 'total_contest_solved', None)
            if c_solved is None:
                c_solved = getattr(sess_rec, 'problems_solved', None)
            if c_solved is None:
                c_solved = getattr(sess_rec, 'questions_solved', None)
            if c_solved is None:
                c_solved = q1_val + q2_val + q3_val + q4_val
            c_solved = int(c_solved or 0)
        c_easy = q1_val
        c_med = q2_val + q3_val
        c_hard = q4_val

        # Authoritative attendance status
        if sess_rec:
            part_st = str(getattr(sess_rec, 'participation_type', None) or getattr(sess_rec, 'participation_status', None) or "").upper()
            if part_st in ('PUBLIC', 'ATTENDED', 'PUBLIC_ATTENDED', 'VERIFIED', 'FINALIZED', 'PUBLIC_LIVE', 'ATTENDED_SOLVED', 'ATTENDED_ZERO'):
                att_status = 'PUBLIC_ATTENDED'
            elif part_st in ('VIRTUAL', 'VIRTUAL_ATTENDED', 'VIRTUAL_PRACTICE'):
                att_status = 'VIRTUAL_ATTENDED'
            elif part_st in ('NOT_ATTENDED', 'ABSENT'):
                att_status = 'NOT_ATTENDED'
            elif c_solved > 0:
                att_status = 'PUBLIC_ATTENDED'
            elif not s.username or len(str(s.username).strip()) < 2:
                att_status = 'PENDING_USERNAME'
            else:
                att_status = 'NOT_ATTENDED'
        else:
            att_status = 'PENDING_USERNAME' if (not s.username or len(str(s.username).strip()) < 2) else 'NOT_ATTENDED'

        row_status = att_status if (sess_rec or (session_id and str(session_id).lower() not in ("all", "none"))) else ("VERIFIED" if is_verified else "UNVERIFIED")

        rows.append(StudentRow(
            s_no=idx,
            reg_no=s.reg_no,
            name=s.name,
            dept=dept_obj.code if dept_obj else "",
            department_name=dept_obj.name if dept_obj else "",
            year=normalize_year_roman(s.year_level, s.reg_no),
            batch=s.batch if hasattr(s, 'batch') and s.batch else "",
            section=sec_obj.name if sec_obj else "",
            institutional_email=s.institutional_email if hasattr(s, 'institutional_email') and s.institutional_email else "",
            leetcode_url=s.leetcode_url or "",
            username=s.username or "",
            primary_leetcode_id=prim_id,
            secondary_leetcode_id=sec_id,
            secondary_leetcode_url=sec_url,
            easy=easy,
            medium=medium,
            hard=hard,
            total_solved=total_solved,
            contest_easy=c_easy,
            contest_medium=c_med,
            contest_hard=c_hard,
            contest_solved=c_solved,
            q1=q1_val,
            q2=q2_val,
            q3=q3_val,
            q4=q4_val,
            attendance_status=att_status,
            contest_rating=round(effective_rating, 1) if (is_verified and effective_rating is not None) else None,
            rating=round(effective_rating, 1) if (is_verified and effective_rating is not None) else None,
            global_rank=g_rank,
            category=category,
            status=row_status,
            accommodation=getattr(s, 'accommodation', '') or '',
            gender=getattr(s, 'gender', '') or '',
            twelfth_cutoff=float(s.twelfth_cutoff) if (hasattr(s, 'twelfth_cutoff') and s.twelfth_cutoff is not None) else None,
            cutoff=float(s.twelfth_cutoff) if (hasattr(s, 'twelfth_cutoff') and s.twelfth_cutoff is not None) else None,
            contests_attended=att_count,
            total_attended=att_count
        ))

    # Centralized Sorting Logic: Total Solved (DESC) -> Rating (DESC) -> Name (ASC)
    sorted_rows = sorted(
        rows,
        key=lambda r: (
            r.total_solved if r.total_solved is not None else -1,
            r.contest_rating if r.contest_rating is not None else -1,
            r.name or ""
        ),
        reverse=True
    )

    # Re-assign sequential S.No (1..N) based on rank
    for i, r in enumerate(sorted_rows, start=1):
        r.s_no = i

    with _ROWS_CACHE_LOCK:
        _STUDENT_ROWS_CACHE[rows_key] = sorted_rows

    return sorted_rows

def fetch_normalized_contests(db: Session, dept_filter: Optional[str] = "ALL", year_filter: Optional[str] = "ALL") -> List[ContestRow]:
    """
    Fetches raw contest participation logs and normalizes into ContestRow objects.
    """
    query = db.query(ContestParticipation).options(
        joinedload(ContestParticipation.student).joinedload(Student.department)
    ).filter(ContestParticipation.participation_type == "OFFICIAL")
    if dept_filter and dept_filter.upper() != "ALL":
        query = query.join(Student).join(Department).filter(
            (Department.code == dept_filter) | (Department.name == dept_filter)
        )

    participations = query.all()
    rows: List[ContestRow] = []

    for idx, p in enumerate(participations, start=1):
        s = p.student
        c_rank_val = int(getattr(p, "contest_rank", 0) or 0)
        rows.append(ContestRow(
            s_no=idx,
            contest_name=getattr(p, "contest_name", ""),
            date=getattr(p, "contest_date", ""),
            reg_no=s.reg_no if s else "",
            student_name=s.name if s else "Unknown",
            dept=s.department.code if (s and s.department) else "",
            year=s.year_level if s else "",
            problems_solved=getattr(p, "problems_solved", 0),
            rank=f"#{c_rank_val:,}" if c_rank_val > 0 else "-",
        ))

    # Fallback to profile stats recent contest info if no ContestParticipation table entries exist
    if not rows:
        students = db.query(Student).options(
            joinedload(Student.stats),
            joinedload(Student.department)
        ).filter((Student.is_active == True) | (Student.is_active.is_(None))).all()
        for idx, s in enumerate(students, start=1):
            st = s.stats
            if st and st.recent_contest_name:
                sync_time = getattr(st, 'last_successful_sync', None) or getattr(st, 'last_updated', None)
                date_str = sync_time.strftime("%Y-%m-%d") if hasattr(sync_time, 'strftime') else (str(sync_time) if sync_time else "")
                iso_str = sync_time.isoformat() if hasattr(sync_time, 'isoformat') else (str(sync_time) if sync_time else None)
                rows.append(ContestRow(
                    s_no=idx,
                    contest_name=st.recent_contest_name,
                    date=date_str,
                    reg_no=getattr(s, "reg_no", ""),
                    student_name=getattr(s, "name", ""),
                    dept=s.department.code if s.department else "",
                    year=getattr(s, "year_level", ""),
                    problems_solved=(
                        int(str(st.recent_contest_score).split("/")[0].strip())
                        if (st.recent_contest_score and str(st.recent_contest_score).split("/")[0].strip().isdigit())
                        else 0
                    ),
                    total_problems=(
                        int(str(st.recent_contest_score).split("/")[1].strip())
                        if (st.recent_contest_score and "/" in str(st.recent_contest_score) and str(st.recent_contest_score).split("/")[1].strip().isdigit())
                        else 4
                    ),
                    rank=f"#{st.contest_global_ranking:,}" if (st.contest_global_ranking and str(st.contest_global_ranking).isdigit() and int(st.contest_global_ranking) > 0) else "-",
                    verified_at=iso_str
                ))

    return rows
