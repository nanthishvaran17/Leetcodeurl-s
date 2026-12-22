from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, BackgroundTasks, Query, Request
from sqlalchemy.orm import Session
from typing import List, Optional
import asyncio
import datetime
import json
import os

from backend.database import get_db
from backend.models import Student, LeetCodeProfileStats, AuditLog, WeeklyStudentProgress, User, LeetCodeActivity, LeetCodeTopicStats, LeetCodeSubmission
from backend.services.authorization_service import apply_role_based_student_filter, require_staff_student_access
from backend.schemas import StudentOut, StudentCreate, ContestResultOut, StudentListOut
from backend.routes.auth import get_current_user, is_protected_super_admin
from backend.security import require_security_access, get_current_user_optional
from backend.leetcode_client import fetch_leetcode_profile, extract_leetcode_username
from backend.ranking import update_all_rankings_and_badges
from backend.logger import logger
from backend.websocket_manager import connection_manager

router = APIRouter(prefix="/api/students", tags=["Students"])
from backend.constants import get_academic_year_filter_clause, get_test_student_exclusion_clauses

from sqlalchemy import func, or_, and_, not_, text

from sqlalchemy.orm import joinedload, defer, selectinload

from backend.cache import cache
from sqlalchemy import desc, asc, nullslast


def _normalize_and_validate_student_phone(
    db: Session,
    raw_phone: Optional[str],
    exclude_student_id: Optional[int] = None
) -> Optional[str]:
    """Normalize student mobile number to E.164 (+91XXXXXXXXXX) and enforce uniqueness."""
    from backend.services.whatsapp_auth_service import normalize_and_validate_phone
    return normalize_and_validate_phone(
        db,
        Student,
        raw_phone,
        exclude_id=exclude_student_id,
        allow_empty=True,
    )

@router.get("/leaderboard-fast")
async def get_leaderboard_fast(
    request: Request,
    dept_id: Optional[int] = None,
    year_level: Optional[str] = None,
    limit: Optional[int] = None,
    refresh: Optional[bool] = False,
    request_db: Session = Depends(get_db)
):
    """
    Ultra-fast leaderboard endpoint for the LandingPage & Department Dashboard.
    Returns slim pre-serialized JSON for all matching students.
    """
    current_user = get_current_user_optional(request, request_db) if request else None
    user_scope = f"{current_user.id}:{current_user.role}" if current_user else "public"
    cache_key = f"leaderboard_fast_v5:{user_scope}:{dept_id}:{year_level}:{limit}"

    if refresh:
        cache.delete(cache_key)
        cache.invalidate_tag("students")
        cache.invalidate_tag("leaderboard")

    def _compute():
        from backend.database import SessionLocal
        with SessionLocal() as db:
            from backend.models import (
                WeeklyPublicResult, WeeklyVirtualResult, WeeklySession,
                LeetCodeContestRatingHistory, LeetCodeProfileStats,
                WeeklyStudentProgress
            )
            import re

            # --- Step 1: Find active target session (excludes future upcoming sessions until contest day) ---
            def _parse_session_date(d_str):
                if not d_str:
                    return datetime.date.min
                try:
                    d_str = str(d_str).strip()
                    if '.' in d_str:
                        parts = d_str.split('.')
                        if len(parts) == 3:
                            return datetime.date(int(parts[2]), int(parts[1]), int(parts[0]))
                    elif '-' in d_str:
                        parts = d_str.split('-')
                        if len(parts) == 3:
                            return datetime.date(int(parts[0]), int(parts[1]), int(parts[2]))
                except Exception:
                    pass
                return datetime.date.min

            today = datetime.datetime.now(datetime.timezone.utc).date()
            sessions = db.query(WeeklySession).all()
            eligible = []
            for s in sessions:
                c_nm = str(s.contest_name or "")
                c_id_str = str(s.contest_id or "")
                if re.search(r'\b(test|mock)\b', c_nm, re.IGNORECASE) or "test" in c_id_str.lower():
                    continue
                s_date = _parse_session_date(s.session_date)
                if s.status in ["FINALIZED", "COMPLETED"] or (s_date <= today and s.status in ["LIVE", "ACTIVE"]):
                    eligible.append((s, s_date))

            def _get_c_num(item):
                s = item[0]
                m = re.search(r'\d+', s.contest_name or '')
                return int(m.group(0)) if m else (s.id or 0)

            eligible_sorted = sorted(eligible, key=_get_c_num, reverse=True)
            target_session = eligible_sorted[0][0] if eligible_sorted else db.query(WeeklySession).filter(WeeklySession.status.in_(["FINALIZED", "COMPLETED"])).order_by(WeeklySession.id.desc()).first()

            target_session_id = target_session.id if target_session else None
            target_contest_name = target_session.contest_name if target_session else "Weekly Contest"
            str(target_session.session_date) if (target_session and target_session.session_date) else None
            c_num = None
            if target_session and target_session.contest_name:
                m = re.search(r'\d+', target_session.contest_name)  # type: ignore
                if m:
                    c_num = int(m.group(0))

            from backend.constants import is_production_department, get_test_student_exclusion_clauses
            # --- Step 2: Load students with a single joined query ---
            query = (
                db.query(Student)
                .outerjoin(Student.stats)
                .options(
                    joinedload(Student.department),
                    joinedload(Student.stats),
                    joinedload(Student.lc_activity).defer(LeetCodeActivity.submission_calendar_json),  # type: ignore
                )
                .filter(
                    Student.is_active == True,
                    *get_test_student_exclusion_clauses(Student),
                )
            )

            if current_user:
                query = apply_role_based_student_filter(query, current_user, db)
            if dept_id:
                query = query.filter(Student.department_id == dept_id)
            if year_level and year_level.strip().upper() not in ('ALL', 'ALL YEARS', ''):
                yr_clause = get_academic_year_filter_clause(Student, year_level)
                if yr_clause is not None:
                    query = query.filter(yr_clause)

            # Sort by solved desc for leaderboard with limit
            query = query.order_by(nullslast(desc(LeetCodeProfileStats.total_solved)), Student.name.asc())
            if isinstance(limit, int) and limit > 0:
                query = query.limit(limit)
            students = [
                st for st in query.all()
                if st.department is None or is_production_department(str(st.department.code or ""), str(st.department.name or ""))
            ]

            if not students:
                return b'[]'

            student_ids = [st.id for st in students]

            # --- Step 3: Batch load all lookup tables in parallel bulk queries ---
            prog_map: dict = {}
            for p in db.query(WeeklyStudentProgress).filter(WeeklyStudentProgress.student_id.in_(student_ids)).all():
                if p.student_id not in prog_map or p.id > prog_map[p.student_id].id:
                    prog_map[p.student_id] = p

            pub_map: dict = {}
            vir_map: dict = {}
            hist_map: dict = {}
            if target_session_id:
                for pr in db.query(WeeklyPublicResult).filter(
                    WeeklyPublicResult.session_id == target_session_id,
                    WeeklyPublicResult.student_id.in_(student_ids)
                ).all():
                    pub_map[pr.student_id] = pr

                for vr in db.query(WeeklyVirtualResult).filter(
                    WeeklyVirtualResult.session_id == target_session_id,
                    WeeklyVirtualResult.student_id.in_(student_ids)
                ).all():
                    vir_map[vr.student_id] = vr

            if c_num:
                from sqlalchemy import or_
                for hr in db.query(LeetCodeContestRatingHistory).filter(
                    or_(
                        LeetCodeContestRatingHistory.contest_name == f"Weekly Contest {c_num}",
                        LeetCodeContestRatingHistory.contest_name == f"Biweekly Contest {c_num}"
                    ),
                    LeetCodeContestRatingHistory.student_id.in_(student_ids)
                ).all():
                    hist_map[hr.student_id] = hr

            from backend.models import LeetCodeAccount
            sec_accounts_map: dict = {}
            for acc in db.query(LeetCodeAccount).filter(LeetCodeAccount.student_id.in_(student_ids)).all():
                if acc.student_id not in sec_accounts_map:
                    sec_accounts_map[acc.student_id] = []
                sec_accounts_map[acc.student_id].append(acc)

            # --- Step 3.5: Precalculate fail-safe dynamic ranks for all active students ---
            all_active_rows = db.query(Student.id, Student.department_id, LeetCodeProfileStats.total_solved)\
                .outerjoin(LeetCodeProfileStats, Student.id == LeetCodeProfileStats.student_id)\
                .filter((Student.is_active == True) | (Student.is_active.is_(None)))\
                .order_by(nullslast(desc(LeetCodeProfileStats.total_solved)), Student.name.asc()).all()

            dynamic_college_ranks: dict = {}
            dynamic_dept_ranks: dict = {}
            dept_counters: dict = {}

            curr_c_rank = 1
            for idx_s, (s_id, d_id, t_solved) in enumerate(all_active_rows):
                val_solved = t_solved or 0
                if val_solved <= 0:
                    continue
                if idx_s > 0:
                    prev_solved = all_active_rows[idx_s - 1][2] or 0
                    if val_solved < prev_solved:
                        curr_c_rank = idx_s + 1
                else:
                    curr_c_rank = 1
                dynamic_college_ranks[s_id] = curr_c_rank

                if d_id:
                    dept_counters[d_id] = dept_counters.get(d_id, 0) + 1
                    dynamic_dept_ranks[s_id] = dept_counters[d_id]

            # --- Step 4: Build slim response dicts (no Pydantic overhead) ---
            results = []
            for st in students:
                s = st.stats
                has_stats = bool(s and s.total_solved is not None)
                is_invalid = bool(s and (s.sync_status in ("invalid_username", "invalid_profile") or s.status in ("INVALID_USERNAME", "INVALID_PROFILE")))
                is_pending = bool(not st.username or not str(st.username).strip() or
                                  (s and (s.sync_status == "pending_username" or s.status == "PENDING_USERNAME")))

                is_verified = has_stats and not is_invalid and not is_pending

                sync_state = "SYNCED" if is_verified else ("INVALID_USERNAME" if is_invalid else "PENDING_USERNAME")
                total_solved = s.total_solved if is_verified else None
                easy_solved = s.easy_solved if is_verified else None
                medium_solved = s.medium_solved if is_verified else None
                hard_solved = s.hard_solved if is_verified else None
                # Only send contest_rating if it was genuinely verified by LeetCode API.
                # When contest_sync_status is not 'ok', the stored 1500.0 is a fake default, not a real rating.
                _raw_cr = s.contest_rating if (s and is_verified) else None
                _contest_verified = s and is_verified and getattr(s, 'contest_sync_status', None) == 'ok'
                if _raw_cr is not None and round(float(_raw_cr)) == 1500 and not _contest_verified:
                    contest_rating = None  # fake default — LeetCode never returned a real rating
                else:
                    contest_rating = int(round(_raw_cr)) if (_raw_cr is not None and float(_raw_cr) > 0 and is_verified) else None

                streak = 0
                if st.lc_activity and st.lc_activity.current_streak is not None:
                    streak = st.lc_activity.current_streak
                elif s and s.max_streak is not None:
                    streak = s.max_streak

                prog = prog_map.get(st.id)
                college_rank = (prog.college_rank if (prog and prog.college_rank) else dynamic_college_ranks.get(st.id)) if is_verified else None
                dept_rank = (prog.dept_rank if (prog and prog.dept_rank) else dynamic_dept_ranks.get(st.id)) if is_verified else None
                weekly_progress = prog.weekly_progress if prog else 0

                if streak == 0 and prog and is_verified:
                    streak = prog.streak_count or 0

                # Contest status — priority: rating history > public result
                contest_status = "NOT_ATTENDED"
                contest_solved = 0
                contest_score_display = "Not Attended"

                h = hist_map.get(st.id)
                pub = pub_map.get(st.id)
                vir = vir_map.get(st.id)

                if h and h.attended:
                    contest_status = "PUBLIC_ATTENDED"
                    contest_solved = h.problems_solved or 0
                    contest_score_display = f"{contest_solved} / 4"
                elif h and not h.attended and (h.problems_solved or 0) > 0:
                    contest_status = "VIRTUAL_ATTENDED"
                    contest_solved = h.problems_solved or 0
                    contest_score_display = f"{contest_solved} / 4"
                elif pub:
                    is_att = pub.participation_status in ("PUBLIC", "PUBLIC_ATTENDED", "ATTENDED")
                    contest_status = pub.participation_status or "NOT_ATTENDED"
                    if is_att:
                        contest_solved = pub.total_contest_solved or (pub.q1 + pub.q2 + pub.q3 + pub.q4)
                        contest_score_display = f"{contest_solved} / 4"
                elif not st.username or not str(st.username).strip():
                    contest_status = "PENDING_USERNAME"
                    contest_score_display = "Data Unavailable"

                sec_id = getattr(st, "secondary_leetcode_id", None)
                sec_url = f"https://leetcode.com/u/{sec_id}/" if sec_id else None

                # Clean public_profile_ranking if it has artificial negative or invalid value
                clean_pub_rank = s.public_profile_ranking if (s and s.public_profile_ranking and s.public_profile_ranking > 0) else None

                results.append({
                    "id": st.id,
                    "name": st.name,
                    "reg_no": st.reg_no,
                    "username": st.username,
                    "primary_leetcode_id": st.primary_leetcode_id or st.username,
                    "secondary_leetcode_id": sec_id,
                    "secondary_leetcode_url": sec_url,
                    "secondary_status": getattr(st, "secondary_status", "none"),
                    "year_level": st.year_level,
                    "department_id": st.department_id,
                    "department": {"id": st.department.id, "name": st.department.name, "code": st.department.code} if st.department else None,
                    "allocation": getattr(st, "allocation", None),
                    "accommodation": st.accommodation,
                    "gender": st.gender,
                    "twelfth_cutoff": st.twelfth_cutoff,
                    "college": getattr(st, "college", None) or "NEC",
                    "phone_number": st.phone_number if current_user else None,
                    "sync_state": sync_state,
                    "version": st.version,
                    "profile_url": f"https://leetcode.com/u/{st.username}/" if (is_verified and st.username) else None,
                    "stats": {
                        "total_solved": total_solved,
                        "easy_solved": easy_solved,
                        "medium_solved": medium_solved,
                        "hard_solved": hard_solved,
                        "contest_rating": contest_rating,
                        "sync_status": s.sync_status if s else "pending_username",
                        "status": s.status if s else "PENDING_USERNAME",
                        "last_verified_at": s.last_verified_at.isoformat() if (s and s.last_verified_at) else None,
                        "recent_contest_score": contest_score_display,
                        "recent_contest_name": target_contest_name,
                        "contest_global_ranking": s.contest_global_ranking if s else None,
                        "public_profile_ranking": clean_pub_rank,
                    } if s else None,
                    "streak_count": streak,
                    "contest_global_ranking": s.contest_global_ranking if s else None,
                    "global_rank": s.contest_global_ranking if s else None,
                    "college_rank": college_rank,
                    "dept_rank": dept_rank,
                    "weekly_progress": weekly_progress,
                    "contest_status": contest_status,
                    "contest_solved": contest_solved,
                    "contest_score_display": contest_score_display,
                    "contest_name": target_contest_name,
                    "contest_number": c_num,
                    "has_virtual": vir is not None and vir.participation_status in ("VIRTUAL_ATTENDED", "VIRTUAL"),
                    "leetcode_accounts": [
                        {
                            "id": a.id,
                            "leetcode_username": a.leetcode_username,
                            "username": a.leetcode_username,
                            "profile_url": a.profile_url
                        } for a in sec_accounts_map.get(st.id, [])
                    ],
                })

            import orjson
            json_bytes = orjson.dumps(results)
            from starlette.responses import Response
            return json_bytes
    json_bytes = await cache.async_get_or_compute(cache_key, _compute, ttl_seconds=600, stale_ttl_seconds=1200, tags=["students", "leaderboard"])
    from starlette.responses import Response
    if isinstance(json_bytes, Response):
        return json_bytes
    return Response(content=json_bytes, media_type="application/json")

from typing import Union
from backend.schemas import StudentPaginatedOut

@router.get("", response_model=Union[List[StudentListOut], StudentPaginatedOut])
async def get_students(
    request: Request,
    dept_id: Optional[int] = None,
    department: Optional[str] = Query(None),
    dept: Optional[str] = Query(None),
    year_level: Optional[str] = None,
    section_id: Optional[int] = None,
    search: Optional[str] = None,
    session_id: Optional[int] = None,
    sort_by: Optional[str] = Query(None, description="solved_desc, solved_asc, name_asc, name_desc, rating_desc, streak_desc"),
    min_solved: Optional[int] = None,
    max_solved: Optional[int] = None,
    verified_only: Optional[bool] = False,
    page: Optional[int] = Query(None, ge=1),
    limit: Optional[int] = Query(None, ge=1, le=500),
    paginated: Optional[bool] = False,
    college: Optional[str] = Query(None),
    request_db: Session = Depends(get_db)
):
    from backend.security import get_current_user_optional

    current_user = get_current_user_optional(request, request_db)
    user_id = current_user.id if current_user else 0
    role_clean = (current_user.role or "").strip().lower() if current_user else ""

    from backend.database import engine as _prod_engine
    bind_id = id(request_db.get_bind()) if request_db is not None else 0
    cache_key = f"students_list_v5:{bind_id}:{user_id}:{role_clean}:{dept_id}:{department}:{dept}:{year_level}:{section_id}:{search}:{session_id}:{sort_by}:{min_solved}:{max_solved}:{verified_only}:{page}:{limit}:{paginated}:{college}"
    def _execute_query(db):
        import re
        from sqlalchemy import or_, and_, not_
        from backend.models import Department
        query = db.query(Student).outerjoin(Student.stats).options(
            joinedload(Student.department),
            joinedload(Student.section),
            joinedload(Student.stats),
            joinedload(Student.lc_profile),
            joinedload(Student.lc_activity)
        ).filter((Student.is_active == True) | (Student.is_active.is_(None)))

        # Centralized Authorization Scope
        if current_user:
            query = apply_role_based_student_filter(query, current_user, db)

        # Resolve effective department ID if passed as string code or name
        effective_dept_id = dept_id
        dept_val = department if isinstance(department, str) else (dept if isinstance(dept, str) else None)
        if effective_dept_id is None and dept_val:
            raw_d = dept_val.strip().upper()
            if raw_d not in ("ALL", "ALL DEPARTMENTS", "ALL_DEPARTMENTS", ""):
                dept_lookup = {
                    "CSE(CS)": 1, "CS": 1, "CYBER": 1, "CYBER SECURITY": 1, "CSE_CS": 1, "CSE-CS": 1, "CSE (CS)": 1,
                    "CSE(IOT)": 2, "IOT": 2, "INTERNET OF THINGS": 2, "CSE_IOT": 2, "CSE-IOT": 2, "CSE (IOT)": 2,
                    "IT": 4, "INFORMATION TECHNOLOGY": 4,
                    "CSE": 5, "AIDS": 10, "ECE": 12, "AGRI": 17, "MECH": 18, "CIVIL": 19, "EEE": 20
                }
                if raw_d in dept_lookup:
                    effective_dept_id = dept_lookup[raw_d]
                else:
                    d_obj = db.query(Department).filter(
                        (func.upper(Department.code) == raw_d) |
                        (Department.code.ilike(f"%{raw_d}%")) |
                        (Department.name.ilike(f"%{raw_d}%"))
                    ).first()
                    if d_obj:
                        effective_dept_id = d_obj.id

        college_val = college if isinstance(college, str) else None
        if college_val and college_val.strip().upper() not in ("ALL", ""):
            col_target = college_val.strip().upper()
            is_nct_cond = or_(
                func.upper(func.coalesce(Student.college, "")) == "NCT",
                func.coalesce(Student.reg_no, "").ilike("7321%"),
                func.coalesce(Student.email, "").ilike("%@nct%"),
                func.coalesce(Student.institutional_email, "").ilike("%@nct%")
            )
            if col_target == "NCT":
                query = query.filter(is_nct_cond)
            elif col_target == "NEC":
                query = query.filter(not_(is_nct_cond))
            else:
                query = query.filter(func.upper(func.coalesce(Student.college, "NEC")) == col_target)

        if effective_dept_id:
            query = query.filter(Student.department_id == effective_dept_id)
        if year_level and year_level.strip().upper() not in ['ALL', 'ALL YEARS', '']:
            yr_clause = get_academic_year_filter_clause(Student, year_level)
            if yr_clause is not None:
                query = query.filter(yr_clause)

        if section_id:
            query = query.filter(Student.section_id == section_id)
        if min_solved is not None and max_solved == 0:
            query = query.filter(or_(LeetCodeProfileStats.total_solved <= 0, LeetCodeProfileStats.total_solved.is_(None)))
        else:
            if min_solved is not None:
                query = query.filter(LeetCodeProfileStats.total_solved >= min_solved)
            if max_solved is not None:
                query = query.filter(LeetCodeProfileStats.total_solved <= max_solved)
        
        if verified_only:
            query = query.filter(LeetCodeProfileStats.sync_status.in_(["success", "OK", "verified"]))

        if search:
            s_exact = search.strip()
            s_clean = re.sub(r'[^a-zA-Z0-9]', '', s_exact)
            s_any = f"%{s_exact}%"
            s_clean_any = f"%{s_clean}%" if s_clean else s_any
            query = query.filter(
                (Student.reg_no.ilike(s_any)) |
                (Student.reg_no.ilike(s_clean_any)) |
                (Student.name.ilike(s_any)) |
                (Student.username.ilike(s_any))
            )

        # Count total scoped matching records
        total_count = None
        if paginated:
            total_count = query.order_by(None).with_entities(func.count(Student.id)).scalar()

        # Server-side sorting
        if sort_by == "solved_desc" or sort_by == "solved":
            query = query.order_by(nullslast(desc(LeetCodeProfileStats.total_solved)), Student.name.asc())
        elif sort_by == "solved_asc":
            query = query.order_by(nullslast(asc(LeetCodeProfileStats.total_solved)), Student.name.asc())
        elif sort_by == "name_desc":
            query = query.order_by(Student.name.desc())
        elif sort_by == "name_asc":
            query = query.order_by(Student.name.asc())
        elif sort_by == "rating_desc" or sort_by == "rating":
            query = query.order_by(nullslast(desc(LeetCodeProfileStats.contest_rating)), Student.name.asc())
        elif sort_by == "streak_desc" or sort_by == "streak":
            query = query.order_by(nullslast(desc(LeetCodeProfileStats.max_streak)), Student.name.asc())
        else:
            query = query.order_by(Student.name.asc())

        # Pagination if page and limit provided
        if isinstance(page, int) and isinstance(limit, int) and page >= 1 and limit >= 1:
            offset = (page - 1) * limit
            students = query.offset(offset).limit(limit).all()
        elif isinstance(limit, int) and limit >= 1:
            students = query.limit(limit).all()
        else:
            students = query.all()

        if not students:
            if paginated:
                return StudentPaginatedOut(total=total_count or 0, items=[], page=page or 1, limit=limit or 50, total_pages=0)
            return []

        # Batch fetch all student progress in 1 single query
        student_ids = [st.id for st in students]
        progs = db.query(WeeklyStudentProgress).filter(
            WeeklyStudentProgress.student_id.in_(student_ids)
        ).all()

        prog_map = {}
        for p in progs:
            if p.student_id not in prog_map or p.id > prog_map[p.student_id].id:
                prog_map[p.student_id] = p

        # Determine target session ID
        from backend.models import WeeklyPublicResult, WeeklyVirtualResult, WeeklySession, LeetCodeContestRatingHistory
        import re

        target_session_id = session_id
        target_session = None
        if not target_session_id:
            def _parse_session_date(d_str):
                if not d_str:
                    return datetime.date.min
                try:
                    d_str = str(d_str).strip()
                    if '.' in d_str:
                        parts = d_str.split('.')
                        if len(parts) == 3:
                            return datetime.date(int(parts[2]), int(parts[1]), int(parts[0]))
                    elif '-' in d_str:
                        parts = d_str.split('-')
                        if len(parts) == 3:
                            return datetime.date(int(parts[0]), int(parts[1]), int(parts[2]))
                except Exception:
                    pass
                return datetime.date.min

            today = datetime.datetime.now(datetime.timezone.utc).date()
            sessions = db.query(WeeklySession).all()
            eligible = []
            for s in sessions:
                c_nm = str(s.contest_name or "")
                c_id_str = str(s.contest_id or "")
                if re.search(r'\b(test|mock)\b', c_nm, re.IGNORECASE) or "test" in c_id_str.lower():
                    continue
                s_date = _parse_session_date(s.session_date)
                if s.status in ["FINALIZED", "COMPLETED"] or (s_date <= today and s.status in ["LIVE", "ACTIVE"]):
                    eligible.append((s, s_date))

            def _get_c_num(item):
                s = item[0]
                m = re.search(r'\d+', s.contest_name or '')
                return int(m.group(0)) if m else (s.id or 0)

            eligible_sorted = sorted(eligible, key=_get_c_num, reverse=True)
            target_session = eligible_sorted[0][0] if eligible_sorted else db.query(WeeklySession).filter(WeeklySession.status.in_(["FINALIZED", "COMPLETED"])).order_by(WeeklySession.id.desc()).first()
            if target_session:
                target_session_id = target_session.id
        else:
            target_session = db.query(WeeklySession).filter(WeeklySession.id == target_session_id).first()

        c_num = None
        target_contest_name = target_session.contest_name if (target_session and target_session.contest_name) else "Weekly Contest"
        if target_session and target_session.contest_name:
            m = re.search(r'\d+', target_session.contest_name)  # type: ignore
            if m:
                c_num = int(m.group(0))

        pub_map = {}
        vir_map = {}
        hist_map = {}
        if target_session_id:
            pub_results = db.query(WeeklyPublicResult).filter(
                WeeklyPublicResult.session_id == target_session_id,
                WeeklyPublicResult.student_id.in_(student_ids)
            ).all()
            for pr in pub_results:
                pub_map[pr.student_id] = pr

            vir_results = db.query(WeeklyVirtualResult).filter(
                WeeklyVirtualResult.session_id == target_session_id,
                WeeklyVirtualResult.student_id.in_(student_ids)
            ).all()
            for vr in vir_results:
                vir_map[vr.student_id] = vr

        if c_num:
            hist_rows = db.query(LeetCodeContestRatingHistory).filter(
                LeetCodeContestRatingHistory.contest_name.ilike(f"%{c_num}%"),
                LeetCodeContestRatingHistory.student_id.in_(student_ids)
            ).all()
            for hr in hist_rows:
                hist_map[hr.student_id] = hr

        # Pre-compute canonical college ranks across all verified solvers
        verified_solvers = [st for st in students if st.stats and st.stats.total_solved is not None and st.stats.sync_status in ("success", "verified")]
        verified_solvers_sorted = sorted(verified_solvers, key=lambda x: (x.stats.total_solved or 0, x.stats.contest_rating or 0), reverse=True)
        rank_map = {st.id: r + 1 for r, st in enumerate(verified_solvers_sorted)}

        def parse_badge_list(b):
            if isinstance(b, str):
                try:
                    p = json.loads(b)
                    return [str(x).strip() for x in p] if isinstance(p, list) else []
                except:
                    pass
            return b if isinstance(b, list) else []

        # Fail-safe dynamic ranks pre-computed ONCE for all active real students (O(1) lookup in loop)
        all_active_rows_main = db.query(Student.id, Student.department_id, LeetCodeProfileStats.total_solved)\
            .outerjoin(LeetCodeProfileStats, Student.id == LeetCodeProfileStats.student_id)\
            .filter((Student.is_active == True) | (Student.is_active.is_(None)), *get_test_student_exclusion_clauses(Student))\
            .order_by(nullslast(desc(LeetCodeProfileStats.total_solved)), Student.name.asc()).all()

        dyn_college_ranks: dict = {}
        dyn_dept_ranks: dict = {}
        d_counters: dict = {}

        c_rank_cursor = 1
        for idx_s, (s_id, d_id, t_solved) in enumerate(all_active_rows_main):
            val_solved = t_solved or 0
            if val_solved <= 0:
                continue
            if idx_s > 0:
                prev_solved = all_active_rows_main[idx_s - 1][2] or 0
                if val_solved < prev_solved:
                    c_rank_cursor = idx_s + 1
            else:
                c_rank_cursor = 1
            dyn_college_ranks[s_id] = c_rank_cursor

            if d_id:
                d_counters[d_id] = d_counters.get(d_id, 0) + 1
                dyn_dept_ranks[s_id] = d_counters[d_id]

        results = []
        for st in students:
            st_out = StudentListOut.model_validate(st)

            # Security Hardening: Redact confidential PII for unauthenticated callers
            if not current_user:
                st_out.email = None
                st_out.phone_number = None
                st_out.institutional_email = None
                st_out.accommodation = None
                st_out.allocation = None
                st_out.twelfth_cutoff = None

            # Rule 1 & 2: Canonical accuracy check — zero out fake/guessed data on invalid/pending profiles
            is_verified = bool(
                st.stats and 
                st.stats.sync_status in ("success", "verified", "OK", "stale") and 
                (st.stats.status in ("verified", "success", "OK", "PROFILE_VERIFIED", "STALE") or st.stats.total_solved is not None) and 
                st.stats.total_solved is not None
            )
            is_invalid = bool(st.stats and (st.stats.sync_status == "invalid_username" or st.stats.status == "INVALID_USERNAME"))
            is_pending = bool(not st.username or not str(st.username).strip() or (st.stats and (st.stats.sync_status == "pending_username" or st.stats.status == "PENDING_USERNAME")))

            if is_invalid:
                st_out.leetcode_url = None
                if st_out.stats:
                    st_out.stats.total_solved = None
                    st_out.stats.easy_solved = None
                    st_out.stats.medium_solved = None
                    st_out.stats.hard_solved = None
                    st_out.stats.contest_rating = None
                    st_out.stats.contest_global_ranking = None
                    st_out.stats.public_profile_ranking = None
                    st_out.stats.status = "INVALID_USERNAME"
                    st_out.stats.sync_status = "invalid_username"
                    st_out.stats.validation_status = "invalid_username"
            elif is_pending:
                st_out.leetcode_url = None
                if st_out.stats:
                    st_out.stats.total_solved = None
                    st_out.stats.easy_solved = None
                    st_out.stats.medium_solved = None
                    st_out.stats.hard_solved = None
                    st_out.stats.contest_rating = None
                    st_out.stats.contest_global_ranking = None
                    st_out.stats.public_profile_ranking = None
                    st_out.stats.status = "PENDING_USERNAME"
                    st_out.stats.sync_status = "pending_username"
                    st_out.stats.validation_status = "pending_username"

            if st_out.stats and st_out.stats.contest_rating is not None:
                if float(st_out.stats.contest_rating) <= 0:
                    st_out.stats.contest_rating = None
                    st_out.stats.contest_global_ranking = None

            # Canonical fields from normalized tables if available
            if st.lc_profile:
                st_out.canonical_username = st.lc_profile.canonical_username if is_verified else None
                st_out.profile_url = st.lc_profile.profile_url if is_verified else None
                st_out.real_name = st.lc_profile.real_name if is_verified else None
                st_out.avatar_url = st.lc_profile.avatar_url if is_verified else None
                st_out.sync_state = st.lc_profile.sync_state
            else:
                st_out.canonical_username = st.username if is_verified else None  # type: ignore
                st_out.profile_url = f"https://leetcode.com/u/{st.username}/" if (is_verified and st.username) else None
                st_out.sync_state = "SYNCED" if is_verified else ("INVALID_USERNAME" if is_invalid else "PENDING_USERNAME")

            if st.lc_activity and st.lc_activity.current_streak is not None:
                st_out.streak_count = st.lc_activity.current_streak or 0
                st_out.longest_streak = st.lc_activity.longest_streak or 0
                st_out.total_active_days = st.lc_activity.total_active_days or 0
            elif st.stats and st.stats.max_streak is not None:
                st_out.streak_count = st.stats.max_streak
                st_out.longest_streak = st.stats.max_streak
                st_out.total_active_days = st.stats.active_days or 0

            # Pre-computed dyn_college_ranks and dyn_dept_ranks used directly via O(1) dict lookup

            latest_prog = prog_map.get(st.id)
            if latest_prog:
                st_out.college_rank = (latest_prog.college_rank if latest_prog.college_rank else dyn_college_ranks.get(st.id)) if is_verified else None
                st_out.dept_rank = (latest_prog.dept_rank if latest_prog.dept_rank else dyn_dept_ranks.get(st.id)) if is_verified else None
                st_out.year_rank = latest_prog.year_rank if is_verified else None
                st_out.section_rank = latest_prog.section_rank if is_verified else None
                st_out.weekly_progress = latest_prog.weekly_progress if is_verified else 0
                if (st_out.streak_count is None or st_out.streak_count == 0) and latest_prog.streak_count:
                    st_out.streak_count = latest_prog.streak_count if is_verified else 0
                st_out.consistency_score = latest_prog.consistency_score if is_verified else 0.0
                st_out.badge_list = parse_badge_list(latest_prog.badge_list)
            else:
                st_out.college_rank = dyn_college_ranks.get(st.id) if is_verified else None
                st_out.dept_rank = dyn_dept_ranks.get(st.id) if is_verified else None

            # Always populate official contest and public profile rankings on st_out
            st_out.contest_global_ranking = getattr(st.stats, 'contest_global_ranking', None) if (st.stats and is_verified) else None
            st_out.public_profile_ranking = getattr(st.stats, 'public_profile_ranking', None) if (st.stats and is_verified) else None
            st_out.global_rank = (
                getattr(st.stats, 'contest_global_ranking', None)
                if (st.stats and getattr(st.stats, 'contest_global_ranking', None) and is_verified)
                else (getattr(st.stats, 'public_profile_ranking', None) if (st.stats and is_verified) else None)
            )

            pub_res = pub_map.get(st.id)
            vir_res = vir_map.get(st.id)
            h_res = hist_map.get(st.id)

            target_contest_name = target_session.contest_name if target_session else "Weekly Contest"
            target_contest_date = target_session.session_date if target_session else None

            if h_res and h_res.attended:
                tot_solved = h_res.problems_solved or 0
                st_out.overall_participation_mode = "PUBLIC"  # type: ignore
                st_out.contest_status = "PUBLIC_ATTENDED"
                st_out.public_contest_result = ContestResultOut(  # type: ignore
                    contest_name=target_contest_name,
                    contest_number=c_num,
                    contest_date=target_contest_date,
                    questions_solved=tot_solved,
                    questions_total=4,
                    score_display=f"{tot_solved} / 4",
                    contest_rank=h_res.contest_rank,
                    contest_rating=int(round(h_res.rating_after)) if h_res.rating_after else None,
                    top_percentage=None,
                    status="PUBLIC_ATTENDED",
                    fetched_at=datetime.datetime.now(datetime.timezone.utc).isoformat()
                )
            elif h_res and not h_res.attended and (h_res.problems_solved or 0) > 0:
                tot_solved = h_res.problems_solved or 0
                st_out.overall_participation_mode = "VIRTUAL"  # type: ignore
                st_out.contest_status = "VIRTUAL_ATTENDED"
                st_out.public_contest_result = ContestResultOut(  # type: ignore
                    contest_name=target_contest_name,
                    contest_number=c_num,
                    contest_date=target_contest_date,
                    questions_solved=tot_solved,
                    questions_total=4,
                    score_display=f"{tot_solved} / 4",
                    contest_rank=None,
                    contest_rating=None,
                    top_percentage=None,
                    status="VIRTUAL_ATTENDED",
                    fetched_at=datetime.datetime.now(datetime.timezone.utc).isoformat()
                )
            elif pub_res:
                tot_solved = pub_res.total_contest_solved or ((pub_res.q1 or 0) + (pub_res.q2 or 0) + (pub_res.q3 or 0) + (pub_res.q4 or 0))
                is_att = pub_res.participation_status in ("PUBLIC", "PUBLIC_ATTENDED", "ATTENDED")
                is_not_att = pub_res.participation_status in ("NOT_ATTENDED", "PUBLIC_NOT_ATTENDED")
                score_disp = f"{tot_solved} / 4" if is_att else ("Not Attended" if is_not_att else "Data Unavailable")
                st_out.overall_participation_mode = "PUBLIC" if is_att else "NONE"  # type: ignore
                st_out.contest_status = pub_res.participation_status or "NOT_ATTENDED"
                st_out.public_contest_result = ContestResultOut(  # type: ignore
                    contest_name=target_contest_name,
                    contest_number=c_num,
                    contest_date=target_contest_date,
                    questions_solved=tot_solved if is_att else 0,
                    questions_total=4,
                    score_display=score_disp,
                    contest_rank=pub_res.contest_rank,
                    contest_rating=pub_res.contest_rating,
                    top_percentage=None,
                    status=pub_res.participation_status or "NOT_ATTENDED",
                    fetched_at=pub_res.last_fetched_at.isoformat() if pub_res.last_fetched_at else None
                )
            else:
                has_uname = bool(st.username and st.username.strip())
                st_out.overall_participation_mode = "NONE"  # type: ignore
                st_out.contest_status = "NOT_ATTENDED" if has_uname else "PENDING_USERNAME"
                st_out.public_contest_result = ContestResultOut(  # type: ignore
                    contest_name=target_contest_name,
                    contest_number=c_num,
                    contest_date=target_contest_date,
                    questions_solved=0,
                    questions_total=4,
                    score_display="Not Attended" if has_uname else "Data Unavailable",
                    contest_rank=None,
                    contest_rating=None,
                    top_percentage=None,
                    status="NOT_ATTENDED" if has_uname else "UNKNOWN",
                    fetched_at=None
                )

            if vir_res:
                tot_solved_v = vir_res.total_contest_solved or (vir_res.q1 + vir_res.q2 + vir_res.q3 + vir_res.q4)
                st_out.virtual_contest_result = ContestResultOut(  # type: ignore
                    contest_name=vir_res.session.contest_name if vir_res.session else "Weekly Contest",
                    contest_number=None,
                    contest_date=vir_res.session.session_date if vir_res.session else None,
                    questions_solved=tot_solved_v,
                    questions_total=4,
                    score_display=f"{tot_solved_v} / 4" if vir_res.participation_status in ("VIRTUAL_ATTENDED", "VIRTUAL") else "Not Attended",
                    contest_rank=getattr(vir_res, 'contest_rank', None),
                    contest_rating=getattr(vir_res, 'contest_rating', None),
                    top_percentage=getattr(vir_res, 'top_percentage', None),
                    status=vir_res.participation_status or "NO_VIRTUAL_RECORD",
                    fetched_at=getattr(vir_res, 'completed_at', None).isoformat() if getattr(vir_res, 'completed_at', None) else None
                )
            else:
                st_out.virtual_contest_result = ContestResultOut(  # type: ignore
                    contest_name="Weekly Contest",
                    contest_number=None,
                    contest_date=None,
                    questions_solved=0,
                    questions_total=4,
                    score_display="Not Attended",
                    contest_rank=None,
                    contest_rating=None,
                    top_percentage=None,
                    status="NO_VIRTUAL_RECORD",
                    fetched_at=None
                )

            results.append(st_out)

        if paginated:
            return StudentPaginatedOut(
                total=total_count or 0,
                items=results,
                page=page or 1,
                limit=limit or 50,
                total_pages=((total_count or 0) + (limit or 50) - 1) // (limit or 50)
            )
        return results

    def _compute():
        from backend.database import SessionLocal
        db = SessionLocal()
        try:
            return _execute_query(db)
        finally:
            db.close()

    if not current_user or role_clean in ("admin", "super admin", "super_admin", "hod"):
        if request_db is not None and request_db.get_bind() is not _prod_engine:
            cached_val = cache.get(cache_key)
            if cached_val is not None:
                return cached_val
            val = _execute_query(request_db)
            cache.set(cache_key, val, ttl_seconds=60, tags=["students", "leaderboard"])
            return val
        return await cache.async_get_or_compute(cache_key, _compute, ttl_seconds=60, stale_ttl_seconds=300, tags=["students", "leaderboard"])
    else:
        return _execute_query(request_db)

@router.get("/sample-excel")
def download_sample_student_excel():
    """
    Generates and returns Student_Import_Sample.xlsx with all 12 student import columns:
    REG NO | NAME | COLLEGE | DEPT | YEAR | BATCH | ACCOMMODATION | 12TH CUT-OFF |
    EMAIL | MOBILE NUMBER | PRIMARY LEETCODE LINK | SECONDARY LEETCODE LINK
    """
    import io
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
    from openpyxl.utils import get_column_letter

    wb = Workbook()
    ws = wb.active
    ws.title = "Students"  # type: ignore
    ws.sheet_view.showGridLines = True  # type: ignore

    headers = [
        "REG NO", "NAME", "COLLEGE", "DEPT", "YEAR", "BATCH",
        "ACCOMMODATION", "12TH CUT-OFF", "EMAIL", "MOBILE NUMBER",
        "PRIMARY LEETCODE LINK", "SECONDARY LEETCODE LINK",
    ]
    # Generous widths so header text never clips or collides with Excel AutoFilter arrows
    col_widths = [20, 26, 20, 18, 16, 18, 28, 24, 34, 26, 44, 44]

    navy_fill = PatternFill(start_color="1B365D", end_color="1B365D", fill_type="solid")
    zebra_fill = PatternFill(start_color="F8FAFC", end_color="F8FAFC", fill_type="solid")
    white_fill = PatternFill(start_color="FFFFFF", end_color="FFFFFF", fill_type="solid")
    font_header = Font(name="Times New Roman", size=11, bold=True, color="FFFFFF")
    font_data = Font(name="Times New Roman", size=10, color="0F172A")
    center = Alignment(horizontal="center", vertical="center")
    left_padded = Alignment(horizontal="left", vertical="center", indent=1)

    border_side = Side(style="thin", color="334155")
    all_borders = Border(
        left=border_side,
        right=border_side,
        top=border_side,
        bottom=border_side,
    )

    for col_idx, (h_text, w) in enumerate(zip(headers, col_widths), start=1):
        cell = ws.cell(row=1, column=col_idx, value=h_text)  # type: ignore
        cell.fill = navy_fill
        cell.font = font_header
        cell.alignment = center
        cell.border = all_borders
        col_letter = get_column_letter(col_idx)
        ws.column_dimensions[col_letter].width = w  # type: ignore

    ws.row_dimensions[1].height = 28  # type: ignore

    # Store MOBILE NUMBER as integer with number_format="0" so Excel never shows
    # the green "Number Stored as Text" warning triangle.
    sample_rows = [
        ["732223CS001", "DINESH R", "NEC", "CSE(CS)", "IV Year", "2023-2027", "Hostel", 189.5, "dinesh.cs23@college.edu", 9876543210, "https://leetcode.com/u/dinesh_cs/", ""],
        ["732224CS002", "AJAY A", "NEC", "CSE(CS)", "III Year", "2024-2028", "Hostel", 182.5, "ajay.cs24@college.edu", 9876543211, "https://leetcode.com/u/ajay_cs/", ""],
        ["732224CI001", "BHARATH K", "NCT", "CSE(IOT)", "III Year", "2024-2028", "Day Scholar", 188, "bharath.iot24@college.edu", 9876543212, "https://leetcode.com/u/bharath_iot/", ""],
        ["732225IT015", "KAVYA S", "NCT", "IT", "II Year", "2025-2029", "Day Scholar", 176, "kavya.it25@college.edu", 9876543213, "https://leetcode.com/u/kavya_it/", ""],
        ["732226EC008", "MANO B", "NEC", "ECE", "I Year", "2026-2030", "Hostel", 184, "mano.ec26@college.edu", 9876543214, "https://leetcode.com/u/mano_ece/", ""],
        ["732224AI012", "NIVETHA P", "NEC", "AIDS", "III Year", "2024-2028", "Hostel", 191, "nivetha.ai24@college.edu", 9876543215, "https://leetcode.com/u/nivetha_ai/", ""],
    ]

    for row_idx, r_data in enumerate(sample_rows, start=2):
        ws.row_dimensions[row_idx].height = 22  # type: ignore
        row_fill = zebra_fill if row_idx % 2 == 1 else white_fill
        for col_idx, val in enumerate(r_data, start=1):
            c = ws.cell(row=row_idx, column=col_idx, value=val)  # type: ignore
            c.font = font_data
            c.fill = row_fill
            c.alignment = left_padded if col_idx in (11, 12) else center
            c.border = all_borders
            if col_idx == 10:
                c.number_format = "0"

    # Freeze top header row and explicitly anchor active selection to A2 (in bottomLeft pane)
    # so Excel never duplicates Row 1 inside the scrollable pane.
    ws.freeze_panes = "A2"  # type: ignore
    sheet_view = ws.views.sheetView[0]  # type: ignore
    if sheet_view.selection:
        sheet_view.selection[0].activeCell = "A2"
        sheet_view.selection[0].sqref = "A2"
    ws.auto_filter.ref = f"A1:{get_column_letter(len(headers))}{len(sample_rows) + 1}"  # type: ignore

    output = io.BytesIO()
    wb.save(output)
    output.seek(0)

    from fastapi.responses import Response
    return Response(
        content=output.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="Student_Import_Sample.xlsx"'}
    )

@router.get("/by-email", response_model=Optional[StudentOut])
def get_student_by_email(
    request: Request,
    email: str = Query(..., description="Student email address"),
    db: Session = Depends(get_db)
):
    from backend.security import extract_current_user_optional
    current_user = extract_current_user_optional(request, db)
    if not current_user:
        raise HTTPException(status_code=401, detail="Authentication required to query student records.")

    clean_email = email.strip().lower()
    def _compute():
        student = db.query(Student).filter(
            (Student.email == clean_email) | (Student.institutional_email == clean_email) |
            (Student.email == email.strip()) | (Student.institutional_email == email.strip())
        ).first()
        if not student:
            student = db.query(Student).filter(
                (func.lower(Student.email) == clean_email) | (func.lower(Student.institutional_email) == clean_email)
            ).first()
        if not student:
            return None
        db.refresh(student)
    from backend.services.realtime_sync_service import publish_realtime_event, serialize_student_ws_payload
    publish_realtime_event(
        db,
        "STUDENT_CREATED",
        {
            "student_id": student.id,
            "entityId": student.id,
            "department_id": student.department_id,
            "version": getattr(student, "version", 1),
            "data": serialize_student_ws_payload(student),
        },
    )

    return StudentOut.model_validate(student).model_dump(mode="json")

    res = cache.get_or_compute(f"st_by_email:{clean_email}", _compute, ttl_seconds=15, tags=["students"])
    return res

@router.get("/{student_id}", response_model=StudentOut)
def get_student_detail(student_id: str, request: Request, db: Session = Depends(get_db)):
    current_user = get_current_user_optional(request, db)

    student = None
    if str(student_id).isdigit():  # type: ignore
        student = db.query(Student).filter(Student.id == int(student_id)).first()
    if not student:
        student = db.query(Student).filter(Student.reg_no == str(student_id).upper()).first()  # type: ignore

    if not student:
        raise HTTPException(status_code=404, detail="Student not found")

    require_staff_student_access(db, current_user, student.id)  # type: ignore
    
    st_out = StudentOut.model_validate(student)
    if not current_user:
        st_out.email = None
        st_out.phone_number = None
        st_out.institutional_email = None
        st_out.accommodation = None
        st_out.allocation = None
        st_out.twelfth_cutoff = None
    from backend.schemas import SecondaryAccountOut
    sec_accs = [
        SecondaryAccountOut(
            id=a.id,
            leetcode_username=a.leetcode_username,
            username=a.leetcode_username,
            profile_url=a.profile_url,
            is_verified=a.is_verified
        ) for a in (student.leetcode_accounts or [])
    ]
    st_out.leetcode_accounts = sec_accs
    st_out.secondary_accounts = sec_accs

    latest_prog = db.query(WeeklyStudentProgress).filter(WeeklyStudentProgress.student_id == student.id).order_by(WeeklyStudentProgress.id.desc()).first()
    if latest_prog:
        st_out.college_rank = latest_prog.college_rank  # type: ignore
        st_out.dept_rank = latest_prog.dept_rank  # type: ignore
        st_out.year_rank = latest_prog.year_rank  # type: ignore
        st_out.section_rank = latest_prog.section_rank  # type: ignore
        st_out.weekly_progress = latest_prog.weekly_progress  # type: ignore
        st_out.streak_count = latest_prog.streak_count  # type: ignore
        st_out.consistency_score = latest_prog.consistency_score  # type: ignore
        
        def _parse_badges(b):
            if isinstance(b, str):
                try:
                    p = json.loads(b)
                    return [str(x).strip() for x in p] if isinstance(p, list) else []
                except: pass
            return b if isinstance(b, list) else []
            
        st_out.badge_list = _parse_badges(latest_prog.badge_list)

    # Dynamic fail-safe rank computation if latest_prog ranks are missing
    if not st_out.college_rank and student.stats and (student.stats.total_solved or 0) > 0:
        c_higher = db.query(func.count(Student.id))\
            .outerjoin(LeetCodeProfileStats, Student.id == LeetCodeProfileStats.student_id)\
            .filter((Student.is_active == True) | (Student.is_active.is_(None)), *get_test_student_exclusion_clauses(Student))\
            .filter(LeetCodeProfileStats.total_solved > (student.stats.total_solved or 0)).scalar() or 0
        st_out.college_rank = c_higher + 1

    if not st_out.dept_rank and student.stats and (student.stats.total_solved or 0) > 0 and student.department_id:
        d_higher = db.query(func.count(Student.id))\
            .outerjoin(LeetCodeProfileStats, Student.id == LeetCodeProfileStats.student_id)\
            .filter((Student.is_active == True) | (Student.is_active.is_(None)), *get_test_student_exclusion_clauses(Student))\
            .filter(Student.department_id == student.department_id)\
            .filter(LeetCodeProfileStats.total_solved > (student.stats.total_solved or 0)).scalar() or 0
        st_out.dept_rank = d_higher + 1

    # Attach contest standings and problem stats (excluding future SCHEDULED sessions)
    from backend.models import WeeklyPublicResult, WeeklyVirtualResult, WeeklySession, ContestParticipation
    from backend.schemas import CanonicalContestOut, CanonicalProblemStatsOut

    pub_count = db.query(func.count(WeeklyPublicResult.id)).join(
        WeeklySession, WeeklyPublicResult.session_id == WeeklySession.id
    ).filter(
        WeeklyPublicResult.student_id == student.id,
        WeeklySession.status != "SCHEDULED",
        WeeklyPublicResult.participation_status.in_(["PUBLIC", "PUBLIC_ATTENDED", "ATTENDED", "PUBLIC_LIVE", "PUBLIC_ATTENDED_SOLVED", "PUBLIC_ATTENDED_ZERO"])
    ).scalar() or 0

    virt_count = db.query(func.count(WeeklyVirtualResult.id)).join(
        WeeklySession, WeeklyVirtualResult.session_id == WeeklySession.id
    ).filter(
        WeeklyVirtualResult.student_id == student.id,
        WeeklySession.status != "SCHEDULED",
        WeeklyVirtualResult.participation_status.in_(["VIRTUAL", "VIRTUAL_ATTENDED", "VIRTUAL_PRACTICE"])
    ).scalar() or 0

    cp_official = db.query(func.count(ContestParticipation.id)).filter(
        ContestParticipation.student_id == student.id,
        ContestParticipation.participation_type == "OFFICIAL",
        ContestParticipation.started == True
    ).scalar() or 0

    cp_virtual = db.query(func.count(ContestParticipation.id)).filter(
        ContestParticipation.student_id == student.id,
        ContestParticipation.participation_type == "VIRTUAL",
        ContestParticipation.started == True
    ).scalar() or 0

    official_total = max(pub_count, cp_official)
    virtual_total = max(virt_count, cp_virtual)

    rating = student.stats.contest_rating if student.stats else None
    global_rank = student.stats.contest_global_ranking if student.stats else None
    recent_name = student.stats.recent_contest_name if student.stats else None

    st_out.lc_contest_standing = CanonicalContestOut(
        contest_rating=rating,
        contest_global_ranking=global_rank,
        attended_count=official_total,
        most_recent_contest_name=recent_name
    )

    if student.stats:
        is_invalid_prof = (
            student.stats.sync_status in ("invalid_username", "invalid_profile") or
            student.stats.status in ("INVALID_USERNAME", "INVALID_PROFILE", "404_NOT_FOUND") or
            student.stats.error_code in ("PROFILE_NOT_FOUND", "INVALID_USERNAME")
        )
        if is_invalid_prof:
            st_out.lc_problem_stats = CanonicalProblemStatsOut(
                total_solved=None,
                easy_solved=None,
                medium_solved=None,
                hard_solved=None,
                profile_global_ranking=None
            )
            if st_out.stats:
                st_out.stats.total_solved = None
                st_out.stats.easy_solved = None
                st_out.stats.medium_solved = None
                st_out.stats.hard_solved = None
                st_out.stats.contest_rating = None
                st_out.stats.contest_global_ranking = None
                st_out.stats.public_profile_ranking = None
                st_out.stats.sync_status = "invalid_profile"
                st_out.stats.status = "INVALID_USERNAME"
                st_out.stats.official_contests = 0
                st_out.stats.virtual_contests = 0
            st_out.leetcode_url = None
        else:
            st_out.lc_problem_stats = CanonicalProblemStatsOut(
                total_solved=student.stats.total_solved,
                easy_solved=student.stats.easy_solved,
                medium_solved=student.stats.medium_solved,
                hard_solved=student.stats.hard_solved,
                profile_global_ranking=student.stats.public_profile_ranking
            )
            if st_out.stats:
                st_out.stats.official_contests = official_total
                st_out.stats.virtual_contests = virtual_total

        if st_out.stats and st_out.stats.contest_rating is not None:
            if float(st_out.stats.contest_rating) <= 0:
                st_out.stats.contest_rating = None
                st_out.stats.contest_global_ranking = None

        if st_out.lc_contest_standing and st_out.lc_contest_standing.contest_rating is not None:
            if float(st_out.lc_contest_standing.contest_rating) <= 0:
                st_out.lc_contest_standing.contest_rating = None
                st_out.lc_contest_standing.contest_global_ranking = None

    # Calculate real DSA Topic Skills for DSA Skill Radar
    topic_rows = db.query(LeetCodeTopicStats).filter(
        LeetCodeTopicStats.student_id == student.id
    ).all()

    topic_map = {}
    for r in topic_rows:
        slug = (r.topic_slug or "").lower().strip()
        name = (r.topic_name or "").lower().strip()
        cnt = r.problems_solved or 0
        if slug:
            topic_map[slug] = max(topic_map.get(slug, 0), cnt)
        if name:
            topic_map[name] = max(topic_map.get(name, 0), cnt)

    arrays_cnt = max(topic_map.get("array", 0), topic_map.get("arrays", 0))
    strings_cnt = max(topic_map.get("string", 0), topic_map.get("strings", 0))
    dp_cnt = max(topic_map.get("dynamic-programming", 0), topic_map.get("dynamic programming", 0), topic_map.get("memoization", 0))
    
    tree_cnt = max(topic_map.get("tree", 0), topic_map.get("binary-tree", 0), topic_map.get("binary tree", 0))
    graph_cnt = max(topic_map.get("graph", 0), topic_map.get("graphs", 0), topic_map.get("breadth-first-search", 0), topic_map.get("depth-first-search", 0))
    trees_graphs_cnt = max(tree_cnt, graph_cnt, round((tree_cnt + graph_cnt) * 0.7))
    
    greedy_cnt = topic_map.get("greedy", 0)
    bs_cnt = max(topic_map.get("binary-search", 0), topic_map.get("binary search", 0), topic_map.get("two-pointers", 0), topic_map.get("two pointers", 0))

    if topic_rows and (arrays_cnt > 0 or strings_cnt > 0 or dp_cnt > 0 or trees_graphs_cnt > 0 or greedy_cnt > 0 or bs_cnt > 0):
        st_out.dsa_skills = [
            {"topic": "Arrays", "score": min(100, round((arrays_cnt / 40.0) * 100)), "solved": arrays_cnt},
            {"topic": "Strings", "score": min(100, round((strings_cnt / 30.0) * 100)), "solved": strings_cnt},
            {"topic": "DP", "score": min(100, round((dp_cnt / 25.0) * 100)), "solved": dp_cnt},
            {"topic": "Trees & Graphs", "score": min(100, round((trees_graphs_cnt / 30.0) * 100)), "solved": trees_graphs_cnt},
            {"topic": "Greedy", "score": min(100, round((greedy_cnt / 20.0) * 100)), "solved": greedy_cnt},
            {"topic": "Binary Search", "score": min(100, round((bs_cnt / 20.0) * 100)), "solved": bs_cnt},
        ]
    else:
        st_out.dsa_skills = [
            {"topic": "Arrays", "score": 0, "solved": 0},
            {"topic": "Strings", "score": 0, "solved": 0},
            {"topic": "DP", "score": 0, "solved": 0},
            {"topic": "Trees & Graphs", "score": 0, "solved": 0},
            {"topic": "Greedy", "score": 0, "solved": 0},
            {"topic": "Binary Search", "score": 0, "solved": 0},
        ]

    # Fetch recent accepted submissions (lazily hydrate from live LeetCode once when DB cache is empty)
    recent_subs = db.query(LeetCodeSubmission).filter(
        LeetCodeSubmission.student_id == student.id
    ).order_by(LeetCodeSubmission.submission_timestamp.desc()).limit(8).all()

    is_profile_invalid = bool(
        student.stats and (
            student.stats.sync_status in ("invalid_username", "invalid_profile") or
            student.stats.status in ("INVALID_USERNAME", "INVALID_PROFILE", "404_NOT_FOUND") or
            student.stats.error_code in ("PROFILE_NOT_FOUND", "INVALID_USERNAME")
        )
    )
    if not recent_subs and not is_profile_invalid and student.username and (student.stats and (student.stats.total_solved or 0) > 0):
        try:
            from backend.services.live_sync_service import fetch_and_persist_recent_submissions_sync
            if fetch_and_persist_recent_submissions_sync(db, student.id, student.username, limit=12) > 0:
                recent_subs = db.query(LeetCodeSubmission).filter(
                    LeetCodeSubmission.student_id == student.id
                ).order_by(LeetCodeSubmission.submission_timestamp.desc()).limit(8).all()
        except Exception:
            pass

    st_out.recent_submissions = [
        {
            "title": s.title or (s.title_slug.replace("-", " ").title() if s.title_slug else "Problem"),
            "title_slug": s.title_slug,
            "lang": s.lang or "code",
            "status": s.status_display or "Accepted",
            "runtime": s.runtime_display,
            "memory": s.memory_display,
            "date": s.submission_timestamp.strftime("%b %d, %Y") if s.submission_timestamp else None,
            "timestamp": s.submission_timestamp.isoformat() if s.submission_timestamp else None
        }
        for s in recent_subs
    ]

    return st_out

@router.post("", response_model=StudentOut)
def create_student(
    student_in: StudentCreate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user=Depends(require_security_access(resource_name="Create Student", required_roles=["admin", "super admin", "hod", "faculty", "staff"]))
):
    existing = db.query(Student).filter(Student.reg_no == student_in.reg_no.upper()).first()
    if existing:
        raise HTTPException(status_code=400, detail=f"Student with Register No '{student_in.reg_no}' already exists.")

    username, std_url, url_status = extract_leetcode_username(student_in.leetcode_url)
    # Normalise username to lowercase for consistent lookup
    if username:
        username = username.lower()
        std_url = f"https://leetcode.com/u/{username}/"
        
        # Prevent duplicate username registration
        existing_username = db.query(Student).filter(func.lower(Student.username) == username).first()
        if existing_username:
            raise HTTPException(status_code=400, detail=f"LeetCode username '{username}' is already registered to student {existing_username.reg_no}.")

    from backend.services.email_identity_service import check_and_generate_email
    
    reg_no_upper = student_in.reg_no.upper()
    email_result = check_and_generate_email(db, reg_no_upper)
    institutional_email = student_in.institutional_email if student_in.institutional_email else email_result.get("email")
    email_status = email_result.get("status", "error")

    clean_phone = _normalize_and_validate_student_phone(db, getattr(student_in, "phone_number", None))

    student = Student(
        reg_no=reg_no_upper,
        name=student_in.name,
        department_id=student_in.department_id,
        year_level=student_in.year_level,
        section_id=student_in.section_id,
        email=student_in.email,
        phone_number=clean_phone,
        institutional_email=institutional_email,
        email_status=email_status,
        leetcode_url=std_url if std_url else student_in.leetcode_url,
        username=username,
        codeforces_username=student_in.codeforces_username,
        hackerrank_username=student_in.hackerrank_username,
        college=(getattr(student_in, "college", None) or "NEC").strip().upper(),
        accommodation=student_in.accommodation,
        gender=student_in.gender.capitalize() if getattr(student_in, 'gender', None) else None,
        twelfth_cutoff=student_in.twelfth_cutoff
    )
    db.add(student)
    db.commit()
    db.refresh(student)

    # Init stats row — sync_status starts as "pending" until background sync runs
    stats = LeetCodeProfileStats(
        student_id=student.id,
        status=url_status,
        sync_status="pending" if username else "not_started",
        validation_status="pending" if username else "not_started",
    )
    db.add(stats)

    audit = AuditLog(
        user_id=current_user.id,
        user_name=current_user.username,
        action="CREATE_STUDENT",
        details=f"Created student {student.reg_no} ({student.name}) username={username or 'none'}"
    )
    db.add(audit)
    db.commit()

    # If created by staff/faculty mentor, auto-assign this new student to their mentorship roster
    _cr_role = (getattr(current_user, "role", "") or "").strip().lower()
    if _cr_role in ("faculty", "staff", "faculty mentor", "staff mentor", "faculty_mentor", "staff_mentor", "professor"):
        try:
            from backend.services.faculty_assignment_service import FacultyAssignmentService
            FacultyAssignmentService.assign_students_to_faculty(
                db=db,
                faculty_id=int(current_user.id),
                student_ids=[student.id],
                assigned_by_id=int(current_user.id),
                background_tasks=background_tasks
            )
        except Exception as _assign_err:
            logger.warning(f"[CREATE_STUDENT_AUTO_ASSIGN_WARN] Could not auto-assign student {student.id} to staff {current_user.id}: {_assign_err}")

    # Trigger background verification+sync immediately after creation so the profile
    # is verified without blocking the HTTP response.  The background task opens its
    # own DB session — it must NEVER reuse the request session.
    if username:
        student_id_for_sync = student.id
        def _bg_sync_new_student():
            from backend.database import SessionLocal as _SL
            from backend.services.live_sync_service import sync_single_student as _sss
            from backend.services.auto_contest_sync_service import sync_student_contest_523_sync
            _bg_db = _SL()
            try:
                _sss(student_id_for_sync, _bg_db)  # type: ignore
                st_obj = _bg_db.query(Student).filter(Student.id == student_id_for_sync).first()
                if st_obj:
                    sync_student_contest_523_sync(st_obj, _bg_db)
            except Exception as _e:
                logger.warning(f"[CREATE_STUDENT_SYNC] Background sync note for student_id={student_id_for_sync}: {_e}")
            finally:
                _bg_db.close()
        background_tasks.add_task(_bg_sync_new_student)
        logger.info(f"[CREATE_STUDENT] Background sync queued for new student {student.reg_no} (username={username})")

    if student.email:
        from backend.services.email_notifications import notify_student_created
        from backend.models import Department
        dept_name = "N/A"
        if student.department_id:
            dept = db.query(Department).filter(Department.id == student.department_id).first()
            if dept:
                dept_name = dept.name
                
        background_tasks.add_task(
            notify_student_created,
            student_email=student.email,  # type: ignore
            student_name=student.name,  # type: ignore
            reg_no=student.reg_no,  # type: ignore
            department=dept_name,  # type: ignore
            year=student.year_level or "N/A"  # type: ignore
        )

    db.refresh(student)
    from backend.services.realtime_sync_service import publish_realtime_event, serialize_student_ws_payload
    publish_realtime_event(
        db,
        "STUDENT_CREATED",
        {
            "student_id": student.id,
            "entityId": student.id,
            "department_id": student.department_id,
            "version": getattr(student, "version", 1),
            "data": serialize_student_ws_payload(student),
        },
    )

    return StudentOut.model_validate(student)

from pydantic import BaseModel

class BulkDeleteRequest(BaseModel):
    student_ids: List[int]
    soft_delete: Optional[bool] = False

class BatchDeletePreviewRequest(BaseModel):
    department_id: Optional[int] = None
    department: Optional[str] = None
    year_level: Optional[str] = None
    college: Optional[str] = None
    soft_delete: Optional[bool] = True

class DeleteByDeptYearRequest(BaseModel):
    department_id: Optional[int] = None
    department: Optional[str] = None
    year_level: Optional[str] = None
    college: Optional[str] = None
    soft_delete: Optional[bool] = False
    student_ids: Optional[List[int]] = None

def _perform_bulk_delete_students(
    student_ids: List[int],
    soft_delete: bool,
    db: Session,
    current_user,
    background_tasks: BackgroundTasks,
    action_name: str = "BULK_DELETE_STUDENTS",
    custom_msg: Optional[str] = None
):
    if not student_ids:
        return {"message": "No students provided for deletion.", "count": 0}

    students = db.query(Student).filter(Student.id.in_(student_ids)).all()
    protected_ids = {s.id for s in students if is_protected_super_admin(s.email)}
    safe_student_ids = [sid for sid in student_ids if sid not in protected_ids]
    if not safe_student_ids:
        raise HTTPException(status_code=403, detail="SECURITY VIOLATION: Primary Super Admin profile is immutable and cannot be deleted.")

    count = len(safe_student_ids)
    students = [s for s in students if s.id in safe_student_ids]
    emails_to_notify = [(s.email, s.name) for s in students if s.email]

    if soft_delete:
        db.query(Student).filter(Student.id.in_(safe_student_ids)).update({"is_active": False}, synchronize_session=False)
        effective_action = "BULK_DEACTIVATE_STUDENTS" if action_name == "BULK_DELETE_STUDENTS" else action_name
        msg = custom_msg or f"Successfully deactivated {count} student records."

        # Send archiving notification for soft-deletes
        try:
            from backend.services.email_notifications import notify_student_archived  # type: ignore
            for email, name in emails_to_notify:
                background_tasks.add_task(notify_student_archived, student_email=email, student_name=name)
        except Exception as e:
            logger.warning(f"[BATCH_DELETE_EMAIL_NOTIF] {e}")

        for sid in safe_student_ids:
            connection_manager.broadcast_sync({
                'type': 'STUDENT_DELETED',
                'student_id': sid,
                'version': 999
            })
    else:
        bind = db.get_bind()
        if bind.dialect.name == "sqlite":
            try:
                sids_str = ",".join(str(int(sid)) for sid in safe_student_ids)
                db.execute(text("PRAGMA foreign_keys = OFF;"))
                try:
                    # Clean up secondary child audit logs referencing faculty_action_queue
                    try:
                        db.execute(text(f"""
                            DELETE FROM "faculty_action_audit_logs"
                            WHERE "action_id" IN (SELECT id FROM "faculty_action_queue" WHERE "student_id" IN ({sids_str}))
                        """))
                    except Exception as faq_err:
                        logger.debug(f"[CASCADE_FAQ_AUDIT] {faq_err}")

                    # Dynamically delete from all tables referencing students
                    res = db.execute(text("SELECT name FROM sqlite_master WHERE type='table'")).fetchall()
                    for (tbl,) in res:
                        tbl_q = str(tbl).replace('"', '""')
                        fks = db.execute(text(f'PRAGMA foreign_key_list("{tbl_q}")')).fetchall()
                        for fk in fks:
                            if str(fk[2]).lower() == 'students':
                                col_q = str(fk[3]).replace('"', '""')
                                try:
                                    db.execute(text(f'DELETE FROM "{tbl_q}" WHERE "{col_q}" IN ({sids_str})'))
                                except Exception as del_err:
                                    logger.debug(f"[CASCADE_TABLE_DEL] {tbl}.{fk[3]}: {del_err}")

                    # Delete from students table itself
                    db.execute(text(f'DELETE FROM "students" WHERE "id" IN ({sids_str})'))
                finally:
                    try:
                        db.execute(text("PRAGMA foreign_keys = ON;"))
                    except Exception:
                        pass
            except Exception as sql_err:
                logger.error(f"[SQLITE_BULK_DELETE_ERROR] {sql_err}")
                db.rollback()
                raise HTTPException(status_code=500, detail=f"Database cascade deletion failed: {str(sql_err)}")
        else:
            from backend.models import Base as _BaseModel
            try:
                # 1. Clean secondary child table (faculty_action_audit_logs -> faculty_action_queue -> students)
                try:
                    with db.begin_nested():
                        db.execute(
                            text(
                                "DELETE FROM faculty_action_audit_logs "
                                "WHERE action_id IN (SELECT id FROM faculty_action_queue WHERE student_id = ANY(:sids))"
                            ),
                            {"sids": safe_student_ids},
                        )
                except Exception as faq_err:
                    logger.debug(f"[PG_CASCADE_FAQ_AUDIT] {faq_err}")

                # 2. Dynamically clean ALL SQLAlchemy child tables with FK -> students.id inside savepoints
                cleaned_pairs = set()
                for tbl in reversed(_BaseModel.metadata.sorted_tables):
                    if tbl.name == "students":
                        continue
                    for fk in tbl.foreign_keys:
                        if fk.column.table.name == "students":
                            col_name = fk.parent.name
                            if (tbl.name, col_name) in cleaned_pairs:
                                continue
                            cleaned_pairs.add((tbl.name, col_name))
                            try:
                                with db.begin_nested():
                                    db.execute(tbl.delete().where(fk.parent.in_(safe_student_ids)))
                            except Exception as e:
                                logger.debug(f"[BATCH_DELETE_CASCADE] {tbl.name}.{col_name}: {e}")

                # 3. Safety net via PostgreSQL information_schema for any unmapped FK table
                try:
                    fk_rows = db.execute(
                        text("""
                            SELECT kcu.table_name, kcu.column_name
                            FROM information_schema.table_constraints tc
                            JOIN information_schema.key_column_usage kcu
                              ON tc.constraint_name = kcu.constraint_name
                             AND tc.table_schema = kcu.table_schema
                            JOIN information_schema.constraint_column_usage ccu
                              ON ccu.constraint_name = tc.constraint_name
                             AND ccu.table_schema = tc.table_schema
                            WHERE tc.constraint_type = 'FOREIGN KEY'
                              AND tc.table_schema = 'public'
                              AND ccu.table_name = 'students'
                        """)
                    ).fetchall()
                    for tbl_name, col_name in fk_rows:
                        if (tbl_name, col_name) in cleaned_pairs:
                            continue
                        cleaned_pairs.add((tbl_name, col_name))
                        tbl_q = str(tbl_name).replace('"', '""')
                        col_q = str(col_name).replace('"', '""')
                        try:
                            with db.begin_nested():
                                db.execute(
                                    text(f'DELETE FROM "{tbl_q}" WHERE "{col_q}" = ANY(:sids)'),
                                    {"sids": safe_student_ids},
                                )
                        except Exception as pg_err:
                            logger.debug(f"[PG_EXTRA_CASCADE] {tbl_name}.{col_name}: {pg_err}")
                except Exception as meta_err:
                    logger.debug(f"[PG_META_CASCADE] {meta_err}")

                db.query(Student).filter(Student.id.in_(safe_student_ids)).delete(synchronize_session=False)
            except Exception as pg_del_err:
                logger.error(f"[PG_BULK_DELETE_ERROR] {pg_del_err}")
                db.rollback()
                raise HTTPException(status_code=500, detail=f"Database deletion failed: {str(pg_del_err)}")

        effective_action = action_name
        msg = custom_msg or f"Successfully deleted {count} student records."

        for sid in safe_student_ids:
            connection_manager.broadcast_sync({
                'type': 'STUDENT_DELETED',
                'student_id': sid,
                'version': 999
            })

    audit = AuditLog(
        user_id=current_user.id,
        user_name=current_user.username,
        action=effective_action,
        details=msg
    )
    db.add(audit)
    db.commit()

    try:
        update_all_rankings_and_badges(db)
    except Exception as rank_err:
        logger.warning(f"Error updating rankings after batch delete: {rank_err}")
    cache.invalidate_tag("students")
    cache.invalidate_tag("leaderboard")
    cache.invalidate_tag("analytics")

    from backend.services.realtime_sync_service import invalidate_all_runtime_caches
    invalidate_all_runtime_caches(bump_db=db)
    connection_manager.broadcast_sync({
        "type": "STUDENT_DELETED",
        "student_ids": safe_student_ids,
        "entityId": safe_student_ids[0] if safe_student_ids else None,
        "version": 999,
    })

    return {"message": msg, "count": count}

def _build_dept_year_filter_query(
    db: Session,
    department_id: Optional[int] = None,
    department: Optional[str] = None,
    year_level: Optional[str] = None,
    college: Optional[str] = None,
    include_inactive: bool = True,
    authorized_dept_ids: Optional[List[int]] = None,
):
    from backend.models import Department, Student
    from backend.constants import get_academic_year_filter_clause, get_test_student_exclusion_clauses

    query = db.query(Student)
    if not include_inactive:
        query = query.filter((Student.is_active == True) | (Student.is_active.is_(None)))

    effective_dept_id = department_id
    dept_val = department if isinstance(department, str) else None
    if effective_dept_id is None and dept_val:
        raw_d = dept_val.strip().upper()
        if raw_d not in ("ALL", "ALL DEPARTMENTS", "ALL_DEPARTMENTS", ""):
            alias_to_code = {
                "CS": "CSE(CS)", "CYBER": "CSE(CS)", "CYBER SECURITY": "CSE(CS)", "CSE_CS": "CSE(CS)", "CSE-CS": "CSE(CS)", "CSE (CS)": "CSE(CS)",
                "IOT": "CSE(IOT)", "INTERNET OF THINGS": "CSE(IOT)", "CSE_IOT": "CSE(IOT)", "CSE-IOT": "CSE(IOT)", "CSE (IOT)": "CSE(IOT)",
                "INFORMATION TECHNOLOGY": "IT",
            }
            canonical_d = alias_to_code.get(raw_d, raw_d)
            d_obj = db.query(Department).filter(func.upper(Department.code) == canonical_d).first()
            if not d_obj:
                d_obj = db.query(Department).filter(
                    (func.upper(Department.code) == raw_d) |
                    (Department.code.ilike(f"%{raw_d}%")) |
                    (Department.name.ilike(f"%{raw_d}%"))
                ).first()
            if d_obj:
                effective_dept_id = d_obj.id
            else:
                dept_lookup = {
                    "CSE(CS)": 1, "CSE(IOT)": 2, "IT": 4, "CSE": 5, "AIDS": 10, "ECE": 12,
                    "AGRI": 17, "MECH": 18, "CIVIL": 19, "EEE": 20
                }
                if canonical_d in dept_lookup:
                    effective_dept_id = dept_lookup[canonical_d]

    if authorized_dept_ids is not None:
        if effective_dept_id:
            if effective_dept_id not in authorized_dept_ids:
                effective_dept_id = authorized_dept_ids[0] if len(authorized_dept_ids) == 1 else effective_dept_id
            query = query.filter(Student.department_id == effective_dept_id, Student.department_id.in_(authorized_dept_ids))
        else:
            query = query.filter(Student.department_id.in_(authorized_dept_ids))
    elif effective_dept_id:
        query = query.filter(Student.department_id == effective_dept_id)

    if year_level and str(year_level).strip().upper() not in ['ALL', 'ALL YEARS', 'ALL_YEARS', '']:
        yr_clause = get_academic_year_filter_clause(Student, str(year_level))
        if yr_clause is not None:
            query = query.filter(yr_clause)

    college_val = college if isinstance(college, str) else None
    if college_val and college_val.strip().upper() not in ("ALL", ""):
        col_target = college_val.strip().upper()
        is_nct_cond = or_(
            func.upper(func.coalesce(Student.college, "")) == "NCT",
            func.coalesce(Student.reg_no, "").ilike("7321%"),
            func.coalesce(Student.email, "").ilike("%@nct%"),
            func.coalesce(Student.institutional_email, "").ilike("%@nct%")
        )
        if col_target == "NCT":
            query = query.filter(is_nct_cond)
        elif col_target == "NEC":
            query = query.filter(not_(is_nct_cond))
        else:
            query = query.filter(func.upper(func.coalesce(Student.college, "NEC")) == col_target)

    return query, effective_dept_id

@router.post("/preview-batch-delete")
def preview_batch_delete(
    req: BatchDeletePreviewRequest,
    db: Session = Depends(get_db),
    current_user=Depends(require_security_access(resource_name="Preview Batch Delete", required_roles=["admin", "super admin", "hod"]))
):
    role = (getattr(current_user, "override_role", None) or getattr(current_user, "role", "") or "").strip().lower()
    soft_delete = True if req.soft_delete is None else bool(req.soft_delete)
    is_admin_role = role in ["admin", "administrator", "super admin", "super_admin"]
    if not soft_delete and not is_admin_role:
        raise HTTPException(
            status_code=403,
            detail="Access restricted: Only Administrators can permanently delete student records. Use soft delete (Recycle Bin) instead."
        )
    auth_dept_ids = None
    if "hod" in role and not is_admin_role:
        from backend.services.authorization_service import get_hod_authorized_department_ids
        auth_dept_ids = get_hod_authorized_department_ids(db, current_user) or (
            [current_user.department_id] if getattr(current_user, "department_id", None) else None
        )

    dept_specified = bool(req.department_id) or (bool(req.department) and str(req.department).strip().upper() not in ("ALL", "ALL DEPARTMENTS", "ALL_DEPARTMENTS", ""))
    year_specified = bool(req.year_level) and str(req.year_level).strip().upper() not in ("ALL", "ALL YEARS", "ALL_YEARS", "")

    if not dept_specified and not year_specified:
        return {
            "count": 0,
            "department_name": "Please select a department",
            "year_level": "Please select a year",
            "college": req.college or "ALL",
            "sample_students": [],
            "message": "Please select a Department and/or Academic Year to target students."
        }

    query, effective_dept_id = _build_dept_year_filter_query(
        db, req.department_id, req.department, req.year_level, req.college, include_inactive=True, authorized_dept_ids=auth_dept_ids
    )
    from backend.models import Department
    students = query.options(joinedload(Student.department)).all()

    protected_count = sum(1 for s in students if is_protected_super_admin(s.email))
    deletable_students = [s for s in students if not is_protected_super_admin(s.email)]

    dept_display = "All Departments"
    if effective_dept_id:
        d_rec = db.query(Department).filter(Department.id == effective_dept_id).first()
        if d_rec:
            dept_display = f"{d_rec.code} - {d_rec.name}"
    elif req.department and str(req.department).strip().upper() not in ("ALL", "ALL DEPARTMENTS", ""):
        dept_display = str(req.department)

    year_display = req.year_level if year_specified else "All Years"

    samples = [
        {
            "id": s.id,
            "reg_no": s.reg_no,
            "name": s.name,
            "department": s.department.code if s.department else "N/A",
            "year_level": s.year_level or "N/A",
            "college": s.college or "NEC",
            "is_active": s.is_active if s.is_active is not None else True
        }
        for s in deletable_students[:1000]
    ]

    return {
        "count": len(deletable_students),
        "total_matched": len(students),
        "protected_count": protected_count,
        "department_name": dept_display,
        "year_level": year_display,
        "college": req.college or "ALL",
        "sample_students": samples,
        "students": samples
    }

@router.post("/delete-by-dept-year")
def delete_students_by_dept_year(
    req: DeleteByDeptYearRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user=Depends(require_security_access(resource_name="Delete Students by Dept and Year", required_roles=["admin", "super admin", "hod"]))
):
    role = (getattr(current_user, "override_role", None) or getattr(current_user, "role", "") or "").strip().lower()
    is_admin_role = role in ["admin", "administrator", "super admin", "super_admin"]
    if not req.soft_delete and not is_admin_role:
        raise HTTPException(
            status_code=403,
            detail="Access restricted: Only Administrators can permanently delete student records. Use soft delete (Recycle Bin) instead."
        )
    auth_dept_ids = None
    if "hod" in role and not is_admin_role:
        from backend.services.authorization_service import get_hod_authorized_department_ids
        auth_dept_ids = get_hod_authorized_department_ids(db, current_user) or (
            [current_user.department_id] if getattr(current_user, "department_id", None) else None
        )

    dept_specified = bool(req.department_id) or (bool(req.department) and str(req.department).strip().upper() not in ("ALL", "ALL DEPARTMENTS", "ALL_DEPARTMENTS", ""))
    year_specified = bool(req.year_level) and str(req.year_level).strip().upper() not in ("ALL", "ALL YEARS", "ALL_YEARS", "")

    if not dept_specified and not year_specified:
        raise HTTPException(status_code=400, detail="Safety check: Please select at least a Department or an Academic Year to delete.")

    query, effective_dept_id = _build_dept_year_filter_query(
        db, req.department_id, req.department, req.year_level, req.college, include_inactive=True, authorized_dept_ids=auth_dept_ids
    )
    from backend.models import Department
    students = query.all()
    if not students:
        return {"message": "No students found matching the selected criteria.", "count": 0}

    if req.student_ids:
        target_ids = set(req.student_ids)
        student_ids = [s.id for s in students if s.id in target_ids]
    else:
        student_ids = [s.id for s in students]

    if not student_ids:
        return {"message": "No matching students were selected for deletion.", "count": 0}

    dept_str = f"Dept #{effective_dept_id}" if effective_dept_id else (req.department or "All Depts")
    if effective_dept_id:
        d_rec = db.query(Department).filter(Department.id == effective_dept_id).first()
        if d_rec:
            dept_str = d_rec.code
    year_str = req.year_level or "All Years"
    college_str = f" [{req.college}]" if req.college and req.college != "ALL" else ""
    action_type = "Deactivated" if req.soft_delete else "Permanently deleted"
    audit_msg = f"{action_type} {len(student_ids)} students from {dept_str} - Year {year_str}{college_str}"

    return _perform_bulk_delete_students(
        student_ids=student_ids,
        soft_delete=bool(req.soft_delete),
        db=db,
        current_user=current_user,
        background_tasks=background_tasks,
        action_name="BATCH_DEACTIVATE_BY_DEPT_YEAR" if req.soft_delete else "BATCH_DELETE_BY_DEPT_YEAR",
        custom_msg=audit_msg
    )

@router.post("/bulk-delete")
def bulk_delete_students(
    req: BulkDeleteRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user=Depends(require_security_access(resource_name="Bulk Delete Students", required_roles=["admin", "super admin"]))
):
    if not req.student_ids:
        raise HTTPException(status_code=400, detail="No student IDs provided for deletion.")

    return _perform_bulk_delete_students(
        student_ids=req.student_ids,
        soft_delete=bool(req.soft_delete),
        db=db,
        current_user=current_user,
        background_tasks=background_tasks,
        action_name="BULK_DEACTIVATE_STUDENTS" if req.soft_delete else "BULK_DELETE_STUDENTS"
    )

class SecondaryAccountSchema(BaseModel):
    leetcode_username: str
    profile_url: Optional[str] = None

class StudentUpdateSchema(BaseModel):
    reg_no: Optional[str] = None
    name: Optional[str] = None
    department_id: Optional[int] = None
    year_level: Optional[str] = None
    section_id: Optional[int] = None
    section: Optional[str] = None
    email: Optional[str] = None
    phone_number: Optional[str] = None
    leetcode_url: Optional[str] = None
    username: Optional[str] = None
    is_active: Optional[bool] = True
    version: Optional[int] = None
    secondary_accounts: Optional[List[SecondaryAccountSchema]] = None
    institutional_email: Optional[str] = None
    allocation: Optional[str] = None
    accommodation: Optional[str] = None
    gender: Optional[str] = None
    twelfth_cutoff: Optional[float] = None
    college: Optional[str] = None


@router.patch("/{student_id}")
@router.put("/{student_id}")
def update_student(
    student_id: str,
    payload: StudentUpdateSchema,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user=Depends(require_security_access(resource_name="Update Student", required_roles=["admin", "super admin", "principal", "management", "director", "hod", "faculty", "staff"]))
):
    import re
    student = None
    if str(student_id).isdigit():  # type: ignore
        student = db.query(Student).filter(Student.id == int(student_id)).first()
    if not student:
        student = db.query(Student).filter(Student.reg_no == str(student_id).upper()).first()  # type: ignore

    if not student:
        raise HTTPException(status_code=404, detail="Student record not found.")

    require_staff_student_access(db, current_user, student.id)  # type: ignore

    current_version = getattr(student, 'version', 1) or 1
    student.version = current_version + 1  # type: ignore

    old_username = student.username
    old_name = student.name
    old_reg_no = student.reg_no
    old_email = student.email
    old_phone = student.phone_number
    old_inst_email = student.institutional_email
    old_dept_name = student.department.name if getattr(student, "department", None) else (str(student.department_id) if student.department_id else None)
    old_year_level = student.year_level
    old_section_name = student.section.name if getattr(student, "section", None) else None
    old_allocation = student.allocation
    old_accommodation = student.accommodation
    old_gender = student.gender
    old_cutoff = student.twelfth_cutoff
    old_college = getattr(student, "college", None)
    old_active = student.is_active
    changes_made = {}
    field_diffs = []
    field_diff_map = {}

    def _record_diff(label: str, key: str, old_v: Any, new_v: Any):
        old_str = str(old_v) if (old_v is not None and str(old_v).strip() != "") else "None"
        new_str = str(new_v) if (new_v is not None and str(new_v).strip() != "") else "None"
        if old_str != new_str:
            field_diffs.append(f"{label}: '{old_str}' -> '{new_str}'")
            field_diff_map[key] = {"old": old_str, "new": new_str}

    # Required field & format validations
    if payload.name is not None:
        clean_name = payload.name.strip()
        if not clean_name:
            raise HTTPException(status_code=400, detail="Student Full Name cannot be empty.")
        if student.name != clean_name:
            changes_made['name'] = clean_name
            student.name = clean_name  # type: ignore

    if payload.reg_no is not None:
        clean_reg_no = payload.reg_no.strip().upper()
        if not clean_reg_no:
            raise HTTPException(status_code=400, detail="Register number cannot be empty.")
        if student.reg_no != clean_reg_no:
            existing = db.query(Student).filter(Student.reg_no == clean_reg_no, Student.id != student.id).first()
            if existing:
                raise HTTPException(status_code=400, detail=f"Student with Register No '{clean_reg_no}' already exists.")
            changes_made['reg_no'] = clean_reg_no
            student.reg_no = clean_reg_no  # type: ignore
            student.email_status = "needs_verification"  # type: ignore

    EMAIL_REGEX = r"^[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+$"

    if payload.email is not None:
        clean_email = payload.email.strip().lower() if payload.email.strip() else None
        if clean_email:
            if not re.match(EMAIL_REGEX, clean_email):
                raise HTTPException(status_code=400, detail=f"Invalid email format: '{clean_email}'.")
        if student.email != clean_email:
            changes_made['email'] = clean_email or "Removed"
            student.email = clean_email  # type: ignore

    if payload.phone_number is not None:
        clean_phone = _normalize_and_validate_student_phone(
            db, payload.phone_number, exclude_student_id=int(student.id)  # type: ignore
        )
        if student.phone_number != clean_phone:
            changes_made['phone_number'] = clean_phone or "Removed"
            student.phone_number = clean_phone  # type: ignore

    if payload.institutional_email is not None:
        clean_inst_email = payload.institutional_email.strip().lower() if payload.institutional_email.strip() else None
        if clean_inst_email:
            if not re.match(EMAIL_REGEX, clean_inst_email):
                raise HTTPException(status_code=400, detail=f"Invalid institutional email format: '{clean_inst_email}'.")
            existing_inst = db.query(Student).filter(Student.institutional_email == clean_inst_email, Student.id != student.id).first()
            if existing_inst:
                raise HTTPException(status_code=400, detail=f"Student with institutional email '{clean_inst_email}' already exists.")
        if student.institutional_email != clean_inst_email:
            changes_made['institutional_email'] = clean_inst_email or "Removed"
            student.institutional_email = clean_inst_email  # type: ignore
            if clean_inst_email:
                student.email_status = "generated"  # type: ignore

    if payload.department_id is not None:
        if student.department_id != payload.department_id:
            from backend.models import Department
            dept = db.query(Department).filter(Department.id == payload.department_id).first()
            changes_made['department'] = dept.name if dept else str(payload.department_id)
            student.department_id = payload.department_id  # type: ignore

    if payload.year_level is not None:
        clean_yl = payload.year_level.strip().upper()
        if clean_yl and student.year_level != clean_yl:
            changes_made['year_level'] = clean_yl
            student.year_level = clean_yl  # type: ignore

    if payload.section_id is not None:
        if student.section_id != payload.section_id:
            student.section_id = payload.section_id  # type: ignore
    elif payload.section and str(payload.section).strip():  # type: ignore
        sec_str = str(payload.section).strip()  # type: ignore
        from backend.models import Section
        matched_sec = db.query(Section).filter(
            Section.department_id == student.department_id,
            Section.name.ilike(sec_str)
        ).first()
        if matched_sec and student.section_id != matched_sec.id:
            student.section_id = matched_sec.id

    if payload.allocation is not None:
        new_allocation = payload.allocation.strip() if payload.allocation.strip() else None
        if student.allocation != new_allocation:
            changes_made['allocation'] = new_allocation or "None"
            student.allocation = new_allocation  # type: ignore

    if payload.accommodation is not None:
        new_acc = payload.accommodation.strip() if payload.accommodation.strip() else None
        if student.accommodation != new_acc:
            changes_made['accommodation'] = new_acc or "None"
            student.accommodation = new_acc  # type: ignore

    if payload.gender is not None:
        clean_gender = payload.gender.strip().capitalize() if payload.gender.strip() else None
        if student.gender != clean_gender:
            changes_made['gender'] = clean_gender or "None"
            student.gender = clean_gender  # type: ignore

    if payload.twelfth_cutoff is not None:
        if student.twelfth_cutoff != payload.twelfth_cutoff:
            changes_made['twelfth_cutoff'] = payload.twelfth_cutoff
            student.twelfth_cutoff = payload.twelfth_cutoff  # type: ignore

    # LeetCode URL / username normalisation 
    url_changed = False
    old_url = student.leetcode_url
    if payload.leetcode_url is not None:
        raw_lc = payload.leetcode_url.strip() if payload.leetcode_url else None
        if raw_lc != old_url:
            url_changed = True
            if raw_lc:
                _parsed_u, _parsed_url, _u_status = extract_leetcode_username(raw_lc)
                if _parsed_u:
                    student.username = _parsed_u.strip()  # type: ignore
                    student.leetcode_url = _parsed_url  # canonical URL  # type: ignore
                else:
                    student.username = None  # type: ignore
                    student.leetcode_url = None  # type: ignore
            else:
                student.username = None  # type: ignore
                student.leetcode_url = None  # type: ignore

    # Direct username override (e.g. from the username field in the edit form)
    if payload.username is not None:
        _direct_u = payload.username.strip()
        if _direct_u:
            if _direct_u.lower() != (old_username or "").strip().lower():
                url_changed = True
                student.username = _direct_u  # type: ignore
                student.leetcode_url = f"https://leetcode.com/u/{_direct_u}/"  # type: ignore
        elif old_username:
            url_changed = True
            student.username = None  # type: ignore
            student.leetcode_url = None  # type: ignore

    if payload.college is not None:
        clean_col = payload.college.strip().upper()
        if clean_col in ("NEC", "NCT"):
            if student.college != clean_col:
                changes_made['college'] = clean_col
                student.college = clean_col

    if payload.is_active is not None:
        student.is_active = payload.is_active  # type: ignore

    if payload.secondary_accounts is not None:
        from backend.models import LeetCodeAccount
        db.query(LeetCodeAccount).filter(LeetCodeAccount.student_id == student.id).delete()
        sec_usernames = []
        for sec in payload.secondary_accounts:
            u_clean = (sec.leetcode_username or "").strip()
            if u_clean:
                # Check duplicate username as primary for another student
                existing_primary = db.query(Student).filter(
                    func.lower(Student.username) == u_clean.lower(),
                    Student.id != student.id
                ).first()
                if existing_primary:
                    raise HTTPException(
                        status_code=400,
                        detail=f"Secondary username '{u_clean}' is already registered as a primary username for student {existing_primary.reg_no}."
                    )
                # Check duplicate username as secondary for another student
                existing_sec = db.query(LeetCodeAccount).filter(
                    func.lower(LeetCodeAccount.leetcode_username) == u_clean.lower(),
                    LeetCodeAccount.student_id != student.id
                ).first()
                if existing_sec:
                    raise HTTPException(
                        status_code=400,
                        detail=f"Secondary username '{u_clean}' is already linked to another student."
                    )
                sec_usernames.append(u_clean)
                url_clean = (sec.profile_url or "").strip() or f"https://leetcode.com/u/{u_clean}/"
                sec_account = LeetCodeAccount(
                    student_id=student.id,
                    leetcode_username=u_clean,
                    normalized_username=u_clean.lower(),
                    profile_url=url_clean,
                    is_verified=True
                )
                db.add(sec_account)
        if sec_usernames:
            student.secondary_leetcode_id = sec_usernames[0]  # type: ignore
            student.secondary_status = "approved"  # type: ignore
        else:
            student.secondary_leetcode_id = None  # type: ignore
            student.secondary_status = "none"  # type: ignore

    old_u_norm = (old_username or "").strip().lower()
    new_u_norm = (student.username or "").strip().lower()
    username_changed = bool(url_changed or (new_u_norm and old_u_norm != new_u_norm))
    
    if username_changed and new_u_norm:
        existing_username = db.query(Student).filter(
            func.lower(Student.username) == new_u_norm,
            Student.id != student.id
        ).first()
        if existing_username:
            raise HTTPException(status_code=400, detail=f"LeetCode username '{student.username}' is already registered to student {existing_username.reg_no}.")

    if username_changed:
        from backend.leetcode_fetcher import clear_leetcode_cache
        if old_username:
            clear_leetcode_cache(old_username)  # type: ignore
        if student.username:
            clear_leetcode_cache(student.username)  # type: ignore

        if student.stats:
            student.stats.sync_status = "fetching"  # type: ignore
            student.stats.status = "FETCHING"  # type: ignore
            student.stats.validation_status = "fetching"  # type: ignore
            student.stats.error_message = None  # type: ignore

    # Commit updated URL/username to DB first before starting fetch (Requirement 17)
    _record_diff("Name", "name", old_name, student.name)
    _record_diff("Reg No", "reg_no", old_reg_no, student.reg_no)
    _record_diff("Email", "email", old_email, student.email)
    _record_diff("Phone", "phone_number", old_phone, student.phone_number)
    _record_diff("Institutional Email", "institutional_email", old_inst_email, student.institutional_email)
    if "department" in changes_made:
        _record_diff("Department", "department", old_dept_name, changes_made["department"])
    _record_diff("Year", "year_level", old_year_level, student.year_level)
    if student.section_id:
        from backend.models import Section as _SecModel
        new_sec_obj = db.query(_SecModel).filter(_SecModel.id == student.section_id).first()
        _record_diff("Section", "section", old_section_name, new_sec_obj.name if new_sec_obj else student.section_id)
    elif old_section_name:
        _record_diff("Section", "section", old_section_name, None)
    _record_diff("Allocation", "allocation", old_allocation, student.allocation)
    _record_diff("Accommodation", "accommodation", old_accommodation, student.accommodation)
    _record_diff("Gender", "gender", old_gender, student.gender)
    _record_diff("12th Cut-off", "twelfth_cutoff", old_cutoff, student.twelfth_cutoff)
    _record_diff("LeetCode ID", "username", old_username, student.username)
    _record_diff("College", "college", old_college, getattr(student, "college", None))
    if old_active != student.is_active:
        _record_diff("Status", "is_active", "Active" if old_active else "Inactive", "Active" if student.is_active else "Inactive")

    db.commit()
    db.refresh(student)

    from backend.services.realtime_sync_service import (
        publish_realtime_event,
        serialize_student_ws_payload,
    )
    full_updated_data = serialize_student_ws_payload(student)

    # Trigger background verification+sync immediately after update so the profile
    # is verified without blocking the HTTP response. The background task opens its
    # own DB session — it must NEVER reuse the request session.
    if username_changed:
        student_id_for_sync = student.id
        def _bg_sync_updated_student():
            from backend.database import SessionLocal as _SL
            from backend.services.live_sync_service import sync_single_student as _sss
            _bg_db = _SL()
            try:
                _sss(student_id_for_sync, _bg_db, force_refresh=True)  # type: ignore
            except Exception as _e:
                logger.warning(f"[UPDATE_STUDENT_SYNC] Background sync note for student_id={student_id_for_sync}: {_e}")
            finally:
                _bg_db.close()
        background_tasks.add_task(_bg_sync_updated_student)
        logger.info(f"[UPDATE_STUDENT] Background sync queued for updated student {student.reg_no} (username={student.username})")

    audit_details = f"Updated student {student.reg_no} ({student.name})"
    if field_diffs:
        audit_details += " | " + " | ".join(field_diffs)
    elif username_changed:
        audit_details += f" | LeetCode ID: '{old_username or 'None'}' -> '{student.username or 'None'}' (re-sync queued)"

    audit = AuditLog(
        user_id=current_user.id,
        user_name=current_user.username,
        action="UPDATE_STUDENT",
        details=audit_details,
    )
    db.add(audit)
    db.commit()

    try:
        from backend.services.audit_service import log_admin_action
        log_admin_action(
            db,
            action="UPDATE_STUDENT",
            action_type="STUDENT_MANAGEMENT",
            description=audit_details,
            current_user=current_user,
            target_type="Student",
            target_id=str(student.reg_no),
            metadata_json={
                "student_id": student.id,
                "reg_no": student.reg_no,
                "student_name": student.name,
                "changes": field_diff_map,
            },
        )
    except Exception as _adm_aud_err:
        logger.debug(f"[UPDATE_STUDENT_ADMIN_AUDIT] Note: {_adm_aud_err}")

    # Background Post-Processing (Async Rankings & Cloud Sync) 
    if changes_made and student.email:
        from backend.services.email_notifications import notify_student_updated
        background_tasks.add_task(
            notify_student_updated,
            recipient_email=student.email,  # type: ignore
            recipient_name=student.name,  # type: ignore
            student_name=student.name,  # type: ignore
            reg_no=student.reg_no,  # type: ignore
            changes=changes_made
        )

    reg_no_val = student.reg_no
    student_payload = {
        "reg_no": student.reg_no,
        "name": student.name,
        "username": student.username,
        "leetcode_url": student.leetcode_url,
        "year_level": student.year_level,
        "phone_number": student.phone_number or "",
        "is_active": student.is_active,
        "updated_at": datetime.datetime.now(datetime.timezone.utc).isoformat() + "Z"
    }

    def _bg_post_update_processing():
        from backend.database import SessionLocal as _SL
        # 1. Best-effort Firestore Sync
        try:
            from backend.services.firestore_service import update_firestore_doc
            update_firestore_doc("students", reg_no_val, student_payload)  # type: ignore
        except Exception as fs_err:
            logger.warning(f"[FIRESTORE UPDATE NOTE] {fs_err}")
            
        # 2. Recalculate rankings in isolated background DB session
        _bg_db = _SL()
        try:
            update_all_rankings_and_badges(_bg_db)
        except Exception as _r_err:
            logger.warning(f"[UPDATE_RANKINGS_NOTE] {_r_err}")
        finally:
            _bg_db.close()

    background_tasks.add_task(_bg_post_update_processing)
    cache.invalidate_tag("students")
    cache.invalidate_tag("leaderboard")
    cache.invalidate_tag("intelligence")

    publish_realtime_event(
        db,
        "STUDENT_UPDATED",
        {
            "student_id": student.id,
            "entityId": student.id,
            "department_id": student.department_id,
            "changes": full_updated_data,
            "data": full_updated_data,
            "version": getattr(student, "version", 1),
        },
    )

    st_out = StudentOut.model_validate(student)
    if not current_user:
        st_out.email = None
        st_out.phone_number = None
        st_out.institutional_email = None
        st_out.accommodation = None
        st_out.allocation = None
        st_out.twelfth_cutoff = None
    from backend.schemas import SecondaryAccountOut
    sec_accs = [
        SecondaryAccountOut(
            id=a.id,
            leetcode_username=a.leetcode_username,
            username=a.leetcode_username,
            profile_url=a.profile_url,
            is_verified=a.is_verified
        ) for a in (student.leetcode_accounts or [])
    ]
    st_out.leetcode_accounts = sec_accs
    st_out.secondary_accounts = sec_accs
    return st_out


@router.get("/{student_id}/audit-history")
def get_student_audit_history(
    student_id: str,
    db: Session = Depends(get_db),
    current_user=Depends(require_security_access(
        resource_name="Student Audit History",
        required_roles=[
            "admin", "super admin", "principal", "management", "director",
            "hod", "placement coordinator", "placement_coordinator",
            "placement officer", "placement_officer", "faculty", "staff"
        ]
    ))
):
    """
    Retrieves secure audit log history & pipeline verification state for a student.
    Enforces authentication, RBAC, and department scoping.
    """
    student = None
    if str(student_id).isdigit():  # type: ignore
        student = db.query(Student).filter(Student.id == int(student_id)).first()
    if not student:
        student = db.query(Student).filter(Student.reg_no == str(student_id).upper()).first()  # type: ignore

    if not student:
        raise HTTPException(status_code=404, detail="Student record not found.")

    require_staff_student_access(db, current_user, student.id)  # type: ignore

    from backend.models import AuditLog, AdminAuditLog, User
    from sqlalchemy import or_

    filter_conditions = []
    if student.reg_no:
        filter_conditions.append(AuditLog.details.ilike(f"%{student.reg_no}%"))
    student_name = str(student.name) if student.name else ""
    if student_name and len(student_name) >= 3:
        filter_conditions.append(AuditLog.details.ilike(f"%({student_name})%"))
        filter_conditions.append(AuditLog.details.ilike(f"%{student_name} ({student.reg_no})%"))

    logs = []
    if filter_conditions:
        logs = db.query(AuditLog).filter(or_(*filter_conditions)).order_by(AuditLog.timestamp.desc()).limit(40).all()

    admin_logs = []
    try:
        adm_conds = [
            (AdminAuditLog.target_type == "Student") & (AdminAuditLog.target_id.in_([str(student.reg_no), str(student.id)])),
        ]
        if student.reg_no:
            adm_conds.append(AdminAuditLog.description.ilike(f"%{student.reg_no}%"))
        admin_logs = db.query(AdminAuditLog).filter(or_(*adm_conds)).order_by(AdminAuditLog.id.desc()).limit(40).all()
    except Exception:
        admin_logs = []

    actor_ids = set()
    actor_usernames = set()
    for l in logs:
        if getattr(l, "user_id", None):
            actor_ids.add(l.user_id)
        if getattr(l, "user_name", None):
            actor_usernames.add(str(l.user_name).strip().lower())
    for al in admin_logs:
        if getattr(al, "admin_user_id", None):
            actor_ids.add(al.admin_user_id)
        if getattr(al, "admin_name", None):
            actor_usernames.add(str(al.admin_name).strip().lower())

    user_by_id = {}
    user_by_name = {}
    if actor_ids or actor_usernames:
        try:
            u_conds = []
            if actor_ids:
                u_conds.append(User.id.in_(list(actor_ids)))
            if actor_usernames:
                u_conds.append(func.lower(User.username).in_(list(actor_usernames)))
            for u in db.query(User).filter(or_(*u_conds)).all():
                user_by_id[u.id] = u
                if u.username:
                    user_by_name[str(u.username).strip().lower()] = u
        except Exception:
            pass

    def _resolve_actor(uid, uname, fallback_role=None):
        u = user_by_id.get(uid) if uid else None
        if not u and uname:
            u = user_by_name.get(str(uname).strip().lower())
        if u:
            return (u.full_name or u.username or uname or "System", u.role or fallback_role or "Staff")
        return (uname or "System", fallback_role or "System")

    def _parse_changes(details_str: Optional[str], meta_changes: Optional[dict] = None):
        parsed = []
        if isinstance(meta_changes, dict) and meta_changes:
            label_map = {
                "name": "Name", "reg_no": "Reg No", "email": "Email",
                "phone_number": "Phone", "institutional_email": "Institutional Email",
                "department": "Department", "year_level": "Year", "section": "Section",
                "allocation": "Allocation", "accommodation": "Accommodation",
                "gender": "Gender", "twelfth_cutoff": "12th Cut-off",
                "username": "LeetCode ID", "college": "College", "is_active": "Status",
            }
            for k, v in meta_changes.items():
                if isinstance(v, dict) and ("old" in v or "new" in v):
                    parsed.append({"field": label_map.get(k, k), "old": str(v.get("old", "None")), "new": str(v.get("new", "None"))})
            if parsed:
                return parsed
        if details_str and "|" in details_str:
            for part in details_str.split("|")[1:]:
                p = part.strip()
                if ":" in p and ("->" in p or "→" in p):
                    fld, rest = p.split(":", 1)
                    sep = "->" if "->" in rest else "→"
                    o_val, n_val = rest.split(sep, 1)
                    parsed.append({
                        "field": fld.strip(),
                        "old": o_val.strip().strip("'"),
                        "new": n_val.strip().strip("'"),
                    })
        return parsed

    combined_entries = []
    seen_sigs = set()
    for l in logs:
        ts = l.timestamp
        ts_iso = ts.isoformat() if ts else None
        actor_name, actor_role = _resolve_actor(getattr(l, "user_id", None), l.user_name)
        ts_bucket = int(ts.timestamp()) // 3 if ts else 0
        sig = (str(l.action or "").upper(), str(l.details or "").strip(), ts_bucket)
        seen_sigs.add(sig)
        combined_entries.append({
            "id": f"audit-{l.id}",
            "action": l.action,
            "details": l.details,
            "user_name": l.user_name or "System",
            "actor_name": actor_name,
            "actor_role": actor_role,
            "changes": _parse_changes(l.details),
            "timestamp": ts_iso,
            "_sort_ts": ts.timestamp() if ts else 0,
        })

    for al in admin_logs:
        ts = getattr(al, "event_timestamp", None) or al.created_at
        ts_bucket = int(ts.timestamp()) // 3 if ts else 0
        sig = (str(al.action or "").upper(), str(al.description or "").strip(), ts_bucket)
        if sig in seen_sigs:
            continue
        seen_sigs.add(sig)
        meta = getattr(al, "metadata_json", None) or {}
        actor_name, actor_role = _resolve_actor(getattr(al, "admin_user_id", None), al.admin_name, getattr(al, "admin_role", None))
        combined_entries.append({
            "id": f"admin-{al.id}",
            "action": al.action,
            "details": al.description,
            "user_name": al.admin_name or "System",
            "actor_name": actor_name,
            "actor_role": actor_role,
            "changes": _parse_changes(al.description, meta.get("changes") if isinstance(meta, dict) else None),
            "timestamp": ts.isoformat() if ts else None,
            "_sort_ts": ts.timestamp() if ts else 0,
        })

    combined_entries.sort(key=lambda e: e["_sort_ts"], reverse=True)
    history_entries = [{k: v for k, v in e.items() if k != "_sort_ts"} for e in combined_entries[:40]]

    st = student.stats

    return {
        "success": True,
        "student": {
            "id": student.id,
            "name": student.name,
            "reg_no": student.reg_no,
            "username": student.username,
            "leetcode_url": student.leetcode_url,
            "department": student.department.name if student.department else None,
            "year_level": student.year_level,
            "section": student.section.name if getattr(student, "section", None) else None,
            "phone_number": student.phone_number,
            "twelfth_cutoff": student.twelfth_cutoff,
            "email": student.email,
            "institutional_email": student.institutional_email,
        },
        "stats_pipeline": {
            "sync_status": st.sync_status if st else "NOT_STARTED",
            "validation_status": getattr(st, "validation_status", "PENDING") if st else "PENDING",
            "last_verified_at": st.last_verified_at.isoformat() if (st and st.last_verified_at) else None,
            "last_attempt_at": getattr(st, "last_attempt_at", None).isoformat() if (st and getattr(st, "last_attempt_at", None)) else None,  # type: ignore
            "error_message": st.error_message if st else None,
            "total_solved": st.total_solved if st else 0,
            "easy_solved": st.easy_solved if st else 0,
            "medium_solved": st.medium_solved if st else 0,
            "hard_solved": st.hard_solved if st else 0,
            "contest_rating": st.contest_rating if st else 0,
        },
        "logs": history_entries
    }



@router.delete("/{student_id}")
def delete_student(
    student_id: str,
    soft_delete: bool = Query(True),
    db: Session = Depends(get_db),
    current_user=Depends(require_security_access(resource_name="Delete Student", required_roles=["admin", "super admin", "hod", "faculty", "staff"]))
):
    student = None
    if str(student_id).isdigit():  # type: ignore
        student = db.query(Student).filter(Student.id == int(student_id)).first()
    if not student:
        student = db.query(Student).filter(Student.reg_no == str(student_id).upper()).first()  # type: ignore

    if not student:
        raise HTTPException(status_code=404, detail="Student record not found.")

    require_staff_student_access(db, current_user, student.id)  # type: ignore
    if not soft_delete:
        role_clean = (getattr(current_user, "role", "") or "").strip().lower()
        if role_clean not in ["admin", "administrator", "super admin", "super_admin"]:
            raise HTTPException(
                status_code=403,
                detail="Access restricted: Only Administrators can permanently delete student records."
            )
    student_id = student.id  # type: ignore

    reg_no = student.reg_no
    name = student.name

    if soft_delete:
        # Atomic conditional update: only update if currently active
        from sqlalchemy import update as sql_update
        stmt = (
            sql_update(Student)
            .where(Student.id == student_id)
            .where((Student.is_active == True) | (Student.is_active.is_(None)))
            .values(is_active=False)
        )
        result = db.execute(stmt)
        db.commit()

        # Idempotency check: if 0 rows were updated, student was already inactive
        if result.rowcount == 0:  # type: ignore
            logger.info(f"[SOFT_DELETE_STUDENT] Student roster record {reg_no} ({name}) is already inactive. Skipping duplicate side effects.")
            return {
                "success": True,
                "message": f"Student roster record {reg_no} ({name}) is already deactivated.",
                "reg_no": reg_no,
                "already_deactivated": True
            }

        logger.info(f"[SOFT_DELETE_STUDENT] Soft-deleted student roster record {reg_no} ({name})")
        connection_manager.broadcast_sync({
            'type': 'STUDENT_DELETED',
            'student_id': student_id,
            'version': 999
        })

        # Sync status to Cloud Firestore safely
        try:
            from backend.services.firestore_service import update_firestore_doc
            update_firestore_doc("students", reg_no, {  # type: ignore
                "is_active": False,
                "deactivated_at": datetime.datetime.now(datetime.timezone.utc).isoformat() + "Z"
            })
        except Exception as fs_err:
            logger.warning(f"[FIRESTORE DELETE NOTE] {fs_err}")

        audit = AuditLog(
            user_id=current_user.id,
            user_name=current_user.username,
            action="SOFT_DELETE_STUDENT",
            details=f"Deactivated student roster record {reg_no} ({name})"
        )
        db.add(audit)
        db.commit()

        from backend.ranking import trigger_debounced_ranking_update
        trigger_debounced_ranking_update()
        cache.invalidate_tag("students")

        from backend.services.realtime_sync_service import publish_realtime_event
        publish_realtime_event(
            db,
            "STUDENT_DELETED",
            {"student_id": student_id, "entityId": student_id, "version": 999},
        )

        return {"success": True, "message": f"Successfully deactivated student roster record {reg_no} ({name})", "reg_no": reg_no}
    else:
        bind = db.get_bind()
        if bind.dialect.name == "sqlite":
            try:
                sid_int = int(student_id)
                db.execute(text("PRAGMA foreign_keys = OFF;"))
                try:
                    db.execute(text(f"""
                        DELETE FROM faculty_action_audit_logs 
                        WHERE action_id IN (SELECT id FROM faculty_action_queue WHERE student_id = {sid_int})
                    """))
                except Exception:
                    pass

                res = db.execute(text("SELECT name FROM sqlite_master WHERE type='table'")).fetchall()
                for (tbl,) in res:
                    fks = db.execute(text(f"PRAGMA foreign_key_list('{tbl}')")).fetchall()
                    for fk in fks:
                        if str(fk[2]).lower() == 'students':
                            col = fk[3]
                            try:
                                db.execute(text(f"DELETE FROM {tbl} WHERE {col} = {sid_int}"))
                            except Exception:
                                pass
                db.execute(text(f"DELETE FROM students WHERE id = {sid_int}"))
                db.execute(text("PRAGMA foreign_keys = ON;"))
            except Exception as sql_err:
                logger.error(f"[SQLITE_DELETE_STUDENT_ERROR] {sql_err}")
                db.rollback()
                raise HTTPException(status_code=500, detail=f"Database student deletion failed: {str(sql_err)}")
        else:
            from backend.models import (
                WeeklySessionSnapshot, MentorNote, StudentStatSnapshot, StudentContestSnapshot,
                StudentContestParticipation, ContestParticipation, FacultyStudentAssignment,
                LeetCodeAccount, LeetCodeActivity, LeetCodeContestRatingHistory,
                WeeklyPublicResult, WeeklyVirtualResult, StudentAssignmentHistory,
                StudentWeeklyTarget, StudentGoal, StudentRiskProfile, StudentSkillProfile,
                StudentLearningPath, OfficialPublicParticipant, PreviousWeekParticipationRecord,
                FacultyActionQueueItem
            )
            for model in (
                LeetCodeProfileStats, WeeklyStudentProgress, WeeklySessionSnapshot, MentorNote,
                StudentStatSnapshot, StudentContestSnapshot, StudentContestParticipation,
                ContestParticipation, FacultyStudentAssignment, LeetCodeAccount,
                LeetCodeActivity, LeetCodeContestRatingHistory, WeeklyPublicResult,
                WeeklyVirtualResult, StudentAssignmentHistory, StudentWeeklyTarget,
                StudentGoal, StudentRiskProfile, StudentSkillProfile, StudentLearningPath,
                OfficialPublicParticipant, PreviousWeekParticipationRecord, FacultyActionQueueItem
            ):
                try:
                    db.query(model).filter(model.student_id == student_id).delete(synchronize_session=False)
                except Exception:
                    pass
            db.delete(student)

        db.commit()
        logger.info(f"[HARD_DELETE_STUDENT] Permanently deleted student record {reg_no} ({name}) with all cascading relations")
        connection_manager.broadcast_sync({
            'type': 'STUDENT_DELETED',
            'student_id': student_id,
            'version': 999
        })

        audit = AuditLog(
            user_id=current_user.id,
            user_name=current_user.username,
            action="DELETE_STUDENT",
            details=f"Permanently deleted student record {reg_no} ({name})"
        )
        db.add(audit)
        db.commit()

        from backend.ranking import trigger_debounced_ranking_update
        trigger_debounced_ranking_update()
        cache.invalidate_tag("students")

        from backend.services.realtime_sync_service import publish_realtime_event
        publish_realtime_event(
            db,
            "STUDENT_DELETED",
            {"student_id": student_id, "entityId": student_id, "version": 999},
        )

        return {"success": True, "message": f"Successfully deleted student record {reg_no} ({name})", "reg_no": reg_no}


@router.post("/validate-import")
async def validate_students_import(
    file: UploadFile = File(...), 
    db: Session = Depends(get_db),
    current_user=Depends(require_security_access(resource_name="Import Pre-Validation", required_roles=["admin", "super admin", "hod"]))
):
    """Parses and validates uploaded Excel roster bytes prior to database insertion."""
    content = await file.read()
    from backend.services.excel_import_service import validate_excel_import_file
    result = validate_excel_import_file(content)
    return result


from fastapi import Form
import json

@router.post("/analyze-import")
async def analyze_students_import(
    file: UploadFile = File(...),
    custom_mapping: Optional[str] = Form(None),
    db: Session = Depends(get_db),
    current_user=Depends(require_security_access(resource_name="Import Pre-Validation", required_roles=["admin", "super admin", "hod"]))
):
    """
    Intelligently analyzes uploaded Excel bytes without writing to production DB.
    Returns detected column mapping, confidence scores, row counts, preview classifications, and new departments.
    """
    content = await file.read()
    mapping_dict = None
    if custom_mapping:
        try:
            mapping_dict = json.loads(custom_mapping)
        except Exception:
            pass
    from backend.services.excel_import_service import analyze_excel_import
    result = analyze_excel_import(content, custom_mapping=mapping_dict)
    return result


@router.post("/commit-import")
async def commit_students_import(
    file: UploadFile = File(...),
    custom_mapping: Optional[str] = Form(None),
    confirmed_new_departments: Optional[str] = Form(None),
    db: Session = Depends(get_db),
    current_user=Depends(require_security_access(resource_name="Import Commit", required_roles=["admin", "super admin", "hod"]))
):
    """
    Executes intelligent batch import commit into database.
    Registers new departments, updates existing records without duplicating reg_no,
    creates new students, invalidates cache, logs audit events, and triggers background LeetCode sync.
    """
    content = await file.read()
    mapping_dict = None
    if custom_mapping:
        try:
            mapping_dict = json.loads(custom_mapping)
        except Exception:
            pass
            
    confirmed_depts_list = None
    if confirmed_new_departments:
        try:
            confirmed_depts_list = json.loads(confirmed_new_departments)
        except Exception:
            pass

    from backend.services.excel_import_service import commit_smart_excel_import
    result = commit_smart_excel_import(
        file_bytes=content,
        custom_mapping=mapping_dict,
        confirmed_new_departments=confirmed_depts_list,
        triggered_by_user=current_user
    )
    return result


@router.post("/import")
async def import_students_async(
    file: UploadFile = File(...), 
    db: Session = Depends(get_db),
    current_user=Depends(require_security_access(resource_name="Import Commit", required_roles=["admin", "super admin", "hod"]))
):
    content = await file.read()
    from backend.services.excel_import_service import start_excel_import_job
    result = start_excel_import_job(content, file.filename, triggered_by=current_user.username)  # type: ignore
    return result

@router.get("/import-status/{job_id}")
def get_import_status(
    job_id: str,
    db: Session = Depends(get_db),
    current_user=Depends(require_security_access(resource_name="Import Status", required_roles=["admin", "super admin", "hod"]))
):
    from backend.services.excel_import_service import import_tracker
    if import_tracker.current_job_id == job_id:
        return import_tracker.to_dict()
    return {"status": "NOT_FOUND"}

from backend.sync_engine import sync_single_student_by_id, sync_tracker

@router.get("/sync-status")
@router.get("/admin/sync/status/{run_id}")
def get_students_sync_status(run_id: Optional[str] = None):
    return sync_tracker.to_dict()

@router.post("/{student_id}/refresh")
@router.post("/{student_id}/refresh-live")
async def refresh_single_student(
    student_id: str,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user)
):
    """
    Refreshes single student statistics within target 30-second limit.
    Enforces strict role-based access control: Staff can only refresh assigned students.
    """
    from backend.services.authorization_service import require_staff_student_access
    student = None
    if str(student_id).isdigit():  # type: ignore
        student = db.query(Student).filter(Student.id == int(student_id)).first()
    if not student:
        student = db.query(Student).filter(Student.reg_no == str(student_id).upper()).first()  # type: ignore

    if not student:
        raise HTTPException(status_code=404, detail="Student record not found.")

    require_staff_student_access(db, current_user, student.id)  # type: ignore
    student_id = student.id  # type: ignore

    try:
        result = await sync_single_student_by_id(student_id, timeout=30.0)  # type: ignore
        if result.get("status") == "failed":
            stats_payload = result.get("stats") or {}
            err_msg = (
                result.get("error")
                or stats_payload.get("error")
                or stats_payload.get("error_message")
                or "Sync failed"
            )
            raise HTTPException(status_code=400, detail=err_msg)

        # Log Audit Record
        try:
            if current_user:
                from backend.models import AuditLog
                audit = AuditLog(
                    user_id=current_user.id,
                    user_name=current_user.username,
                    action="REFRESH_STUDENT_LIVE",
                    details=f"Refreshed live stats for student {student_id} ({result.get('name')}) - status: {result.get('status')}"
                )
                db.add(audit)
                db.commit()
        except Exception:
            pass

        db.expire_all()
        student = db.query(Student).filter(Student.id == student_id).first()
        st = student.stats if student else None
        if student:
            from backend.services.realtime_sync_service import (
                publish_realtime_event,
                serialize_student_ws_payload,
            )
            ws_payload = serialize_student_ws_payload(student)
            publish_realtime_event(
                db,
                "STUDENT_UPDATED",
                {
                    "student_id": student.id,
                    "entityId": student.id,
                    "department_id": student.department_id,
                    "changes": ws_payload,
                    "data": ws_payload,
                    "version": getattr(student, "version", 1),
                },
            )
        return {
            "message": f"Refreshed stats for {result.get('name')}",
            "status": result.get("status"),
            "last_verified_at": result.get("last_verified_at"),
            "total_solved": st.total_solved if st else None,
            "easy_solved": st.easy_solved if st else None,
            "medium_solved": st.medium_solved if st else None,
            "hard_solved": st.hard_solved if st else None,
            "contest_rating": st.contest_rating if (st and st.contest_rating is not None) else None,
            "contest_global_ranking": st.contest_global_ranking if st else None,
            "stats": {
                "total_solved": st.total_solved if st else None,
                "easy_solved": st.easy_solved if st else None,
                "medium_solved": st.medium_solved if st else None,
                "hard_solved": st.hard_solved if st else None,
                "contest_rating": st.contest_rating if (st and st.contest_rating is not None) else None,
                "contest_global_ranking": st.contest_global_ranking if st else None,
                "sync_status": st.sync_status if st else "failed",
                "status": st.status if st else "pending",
                "last_verified_at": st.last_verified_at.isoformat() if st and st.last_verified_at else None
            },
            "profile_data": result.get("stats")
        }
    except HTTPException:
        raise
    except ValueError as val_err:
        raise HTTPException(status_code=404, detail=str(val_err))
    except Exception as err:
        raise HTTPException(status_code=500, detail=f"Sync error: {err}")

from fastapi import Header, HTTPException

from backend.services.live_sync_service import start_full_sync_job, sync_tracker

@router.post("/refresh-all")
@router.post("/sync-all")
@router.post("/admin/sync/start")
@router.post("/admin/sync/batch")
async def trigger_batch_sync(
    request: Request,
    limit: Optional[int] = Query(None, description="Limit the number of students to sync (for testing)"),
    mode: Optional[str] = Query("async", description="'async' for frontend triggering, 'sync' for Cloud Scheduler triggering"),
    x_scheduler_token: Optional[str] = Header(None, alias="X-CloudScheduler-Token"),
    current_user: Optional[User] = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Triggers a global batch sync of all active LeetCode profiles safely.
    Returns immediately with a job_id for frontend tracking.
    """
    # Security: Require either a valid logged-in user OR the exact secret Cloud Scheduler token
    expected_token = os.getenv("CLOUD_SCHEDULER_SECRET", "super-secret-sync-token")
    is_scheduler = (x_scheduler_token == expected_token)
    
    if not current_user and not is_scheduler:
        raise HTTPException(status_code=401, detail="Unauthorized access to sync engine")

    if current_user and current_user.role not in ["Admin", "Super Admin", "HOD", "Staff", "admin", "super admin"]:
        raise HTTPException(status_code=403, detail="Insufficient privileges to trigger sync")

    triggered_by = "scheduler" if is_scheduler else (current_user.email if current_user else "admin")

    try:
        # The service enforces atomic DB-level locking and returns immediately.
        result = start_full_sync_job(db, triggered_by=triggered_by)  # type: ignore
        
        if result.get("already_running"):
            return {
                "runId": result.get("job_id"),
                "status": "busy",
                "message": result.get("message"),
                "progress": sync_tracker.to_dict() if sync_tracker.is_running else {}
            }
            
        return {
            "runId": result.get("job_id"),
            "status": "started",
            "total": result.get("total_records"),
            "message": result.get("message"),
            "sync_status_url": f"/api/students/admin/sync/status/{result.get('job_id')}"
        }
    except Exception as e:
        logger.error(f"[API] Error triggering full sync: {e}")
        raise HTTPException(status_code=500, detail="Failed to trigger synchronization job")


# 
# LEETCODE ACCOUNT VALIDATION ENDPOINT
# Read-only: validates the account exists + identity matches, no DB writes.
# 

class LeetCodeValidateRequest(BaseModel):
    leetcode_url: Optional[str] = None
    username: Optional[str] = None

@router.post("/{student_id}/validate-leetcode")
async def validate_leetcode_account(
    student_id: str,
    payload: LeetCodeValidateRequest,
    db: Session = Depends(get_db),
    current_user=Depends(require_security_access(
        resource_name="Validate LeetCode Account",
        required_roles=["admin", "super admin", "hod", "faculty", "staff"]
    ))
):
    """
    Validates a LeetCode username/URL against the live LeetCode API.

    Flow:
      1. Normalise + validate the format.
      2. Fetch the public profile via LeetCode GraphQL (same as the sync engine).
      3. Verify the returned canonical username matches the requested one.
      4. Return a structured validation status — does NOT write to the database.

    Use this before saving a new/changed LeetCode username so the UI can surface
    'Validating → Fetching → Verified ' / 'Username not found' feedback without
    waiting for a full background sync to complete.
    """
    # student_id=0 or "0" is a sentinel for "validate a new account before creation"
    try:
        sid_int = int(str(student_id).strip())
    except (ValueError, TypeError):
        sid_int = 0

    if sid_int > 0:
        student = db.query(Student).filter(Student.id == sid_int).first()
        if not student:
            # Check by register number as fallback
            student = db.query(Student).filter(Student.reg_no == str(student_id).strip()).first()
            if not student:
                raise HTTPException(status_code=404, detail="Student record not found.")

    # Resolve input: explicit username takes precedence over URL
    raw_input = (payload.username or "").strip() or (payload.leetcode_url or "").strip()
    if not raw_input:
        return {
            "validation_status": "INVALID_FORMAT",
            "message": "No username or LeetCode URL provided.",
            "username": None,
            "canonical_url": None,
            "can_save": False,
        }

    # Step 1 — Format validation (no network call yet)
    parsed_username, parsed_url, u_status = extract_leetcode_username(raw_input)
    if u_status != "OK" or not parsed_username:
        return {
            "validation_status": "INVALID_FORMAT",
            "message": f"Invalid LeetCode username or URL format: {u_status}",
            "username": None,
            "canonical_url": None,
            "can_save": False,
        }

    parsed_username = parsed_username.lower()

    # Fast-Path: If student record already has verified stats matching this username, return immediately (< 0.05s)
    if student and student.username and student.username.strip().lower() == parsed_username:
        if student.stats and student.stats.total_solved is not None and student.stats.sync_status in ("success", "verified", "OK"):
            return {
                "validation_status": "VALID",
                "message": f"LeetCode account '{student.username}' verified instantly via active record.",
                "username": student.username,
                "canonical_url": parsed_url or f"https://leetcode.com/u/{student.username}/",
                "can_save": True,
                "profile_data": {
                    "total_solved": student.stats.total_solved,
                    "easy_solved": student.stats.easy_solved,
                    "medium_solved": student.stats.medium_solved,
                    "hard_solved": student.stats.hard_solved,
                    "contest_rating": student.stats.contest_rating,
                    "ranking": student.stats.public_profile_ranking or student.stats.contest_global_ranking,
                }
            }

    # Step 2 — LeetCode fetch (checks fast in-memory cache first for sub-0.1s response)
    try:
        result = await asyncio.wait_for(
            fetch_leetcode_profile(parsed_username, force_refresh=False, timeout=8.0, max_retries=1),
            timeout=10.0
        )
    except asyncio.TimeoutError:
        return {
            "validation_status": "NETWORK_ERROR",
            "message": "LeetCode API did not respond in time. Please try again.",
            "username": parsed_username,
            "canonical_url": parsed_url,
            "can_save": False,
        }
    except Exception as exc:
        logger.warning(f"[VALIDATE_LC] Unexpected error for '{parsed_username}': {exc}")
        return {
            "validation_status": "FETCH_FAILED",
            "message": f"Could not reach LeetCode API: {exc}",
            "username": parsed_username,
            "canonical_url": parsed_url,
            "can_save": False,
        }

    # Step 3 — Map fetcher status to structured validation status
    fetcher_status = result.get("status", "")

    if fetcher_status in ("success", "OK"):
        canonical = result.get("username", parsed_username)
        return {
            "validation_status": "VALID",
            "message": f"LeetCode account '{canonical}' verified successfully.",
            "username": canonical,
            "canonical_url": f"https://leetcode.com/u/{canonical}/",
            "can_save": True,
            "profile_data": {
                "total_solved": result.get("total_solved"),
                "easy_solved": result.get("easy_solved"),
                "medium_solved": result.get("medium_solved"),
                "hard_solved": result.get("hard_solved"),
                "contest_rating": result.get("contest_rating"),
                "ranking": result.get("ranking"),
                "recent_contest": result.get("recent_contest_name"),
            }
        }

    elif fetcher_status == "INVALID_USERNAME":
        return {
            "validation_status": "ACCOUNT_NOT_FOUND",
            "message": f"No LeetCode account found for username '{parsed_username}'.",
            "username": parsed_username,
            "canonical_url": None,
            "can_save": False,
        }

    elif fetcher_status == "IDENTITY_MISMATCH":
        return {
            "validation_status": "IDENTITY_MISMATCH",
            "message": result.get("error_message") or "LeetCode returned a different username than requested.",
            "username": parsed_username,
            "canonical_url": None,
            "can_save": False,
        }

    elif fetcher_status == "FETCH_FAILED":
        err = result.get("error_message") or "Profile fetch failed."
        # Distinguish rate-limit from generic failure
        if "429" in err or "rate" in err.lower():
            return {
                "validation_status": "RATE_LIMITED",
                "message": "LeetCode is temporarily rate-limiting requests. Please wait a minute and try again.",
                "username": parsed_username,
                "canonical_url": None,
                "can_save": False,
            }
        return {
            "validation_status": "FETCH_FAILED",
            "message": err,
            "username": parsed_username,
            "canonical_url": None,
            "can_save": False,
        }

    else:
        return {
            "validation_status": "FETCH_FAILED",
            "message": result.get("error_message") or f"Unexpected fetch status: {fetcher_status}",
            "username": parsed_username,
            "canonical_url": None,
            "can_save": False,
        }

@router.post("/{student_id}/generate-email")
def trigger_generate_institutional_email(
    student_id: int,
    db: Session = Depends(get_db),
    current_user = Depends(require_security_access(resource_name="Email Generation", required_roles=["admin", "super admin", "hod"]))
):
    """
    Manually triggers institutional email generation for a student.
    Used for overriding/regeneration after a registration number edit.
    """
    student = db.query(Student).filter(Student.id == student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found.")
        
    if not student.reg_no:
        raise HTTPException(status_code=400, detail="Student has no registration number.")
        
    from backend.services.email_identity_service import check_and_generate_email
    
    result = check_and_generate_email(db, student.reg_no, current_assigned=student.institutional_email)  # type: ignore
    
    if result["status"] == "needs_verification":
        raise HTTPException(status_code=409, detail=result["message"])
    elif result["status"] == "error":
        raise HTTPException(status_code=400, detail=result["message"])
        
    if result["email"]:
        student.institutional_email = result["email"]
        student.email_status = result["status"]
        db.commit()
        
    return {
        "success": True, 
        "institutional_email": student.institutional_email,
        "email_status": student.email_status,
        "message": result["message"]
    }


@router.post("/bulk-generate-emails")
def bulk_generate_emails(
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user=Depends(require_security_access(resource_name="Generate Institutional Emails", required_roles=["admin", "super admin"]))
):
    from backend.services.email_identity_service import check_and_generate_email
    
    students_needing_emails = db.query(Student).filter(
        (Student.institutional_email == None) | (Student.institutional_email == "")
    ).all()
    
    generated_count = 0
    error_count = 0
    
    for student in students_needing_emails:
        if not student.reg_no:
            continue
            
        result = check_and_generate_email(db, student.reg_no, current_assigned=student.institutional_email)  # type: ignore
        if result["status"] == "generated" and result["email"]:
            student.institutional_email = result["email"]
            student.email_status = "generated"  # type: ignore
            generated_count += 1
        else:
            error_count += 1
            
    if generated_count > 0:
        db.commit()
        
    audit = AuditLog(
        user_id=current_user.id,
        user_name=current_user.username,
        action="BULK_GENERATE_EMAILS",
        details=f"Generated {generated_count} missing institutional emails. Errors: {error_count}"
    )
    db.add(audit)
    db.commit()
    
    return {
        "success": True, 
        "generated_count": generated_count,
        "error_count": error_count,
        "message": f"Successfully generated {generated_count} institutional emails."
    }


class SecondaryAccountRequest(BaseModel):
    secondary_leetcode_id: str

class SecondaryAccountApproval(BaseModel):
    student_id: int
    action: str

@router.post("/me/secondary-account")
def request_secondary_account(
    payload: SecondaryAccountRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    student = db.query(Student).filter(Student.email == current_user.email).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student profile not found.")
    
    sec_id = payload.secondary_leetcode_id.strip()
    if not sec_id:
        raise HTTPException(status_code=400, detail="Secondary LeetCode ID cannot be empty.")
    
    if student.primary_leetcode_id == sec_id or student.username == sec_id:
        raise HTTPException(status_code=400, detail="Secondary ID cannot be the same as the Primary ID.")

    existing = db.query(Student).filter(
        (Student.primary_leetcode_id == sec_id) |
        (Student.username == sec_id) |
        (Student.secondary_leetcode_id == sec_id)
    ).first()

    if existing and existing.id != student.id:
        raise HTTPException(status_code=400, detail="This LeetCode ID is already registered to another student.")

    student.secondary_leetcode_id = sec_id  # type: ignore
    student.secondary_status = "pending_approval"  # type: ignore
    db.commit()

    return {"status": "success", "message": "Secondary account requested and is pending approval."}

