from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from sqlalchemy import func, or_, and_, desc
from typing import List, Optional, Dict, Any, Tuple
import datetime
import asyncio
from zoneinfo import ZoneInfo
from collections import defaultdict
import json

from backend.database import get_db
from backend.models import (
    Student, StudentStatSnapshot, StudentContestSnapshot, Department, User, LeetCodeProfileStats,
    LeetCodeContestRatingHistory, WeeklyPublicResult, WeeklyVirtualResult, LeetCodeActivity,
    PreviousWeekParticipationRecord, LeetCodeLanguageStats, LeetCodeSubmission, LeetCodeBadge,
    LeetCodeTopicStats
)
from backend.constants import resolve_authentic_contest_rating
from backend.config.report_config import coerce_year_roman
from backend.security import get_current_user_optional
from backend.services.authorization_service import apply_role_based_student_filter
from backend.cache import cache
from backend.logger import logger

router = APIRouter(prefix="/api/analytics", tags=["Analytics & Graphs"])

IST_TZ = ZoneInfo("Asia/Kolkata")
UTC_TZ = datetime.timezone.utc

def resolve_date_range(period: str, custom_start: Optional[str] = None, custom_end: Optional[str] = None) -> Tuple[datetime.datetime, datetime.datetime]:
    now_ist = datetime.datetime.now(IST_TZ)
    start_dt = None
    end_dt = now_ist
    
    p = (period or "30d").lower().strip()
    if p in ("today", "daily"):
        start_dt = now_ist.replace(hour=0, minute=0, second=0, microsecond=0)
    elif p in ("yesterday",):
        start_dt = (now_ist - datetime.timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
        end_dt = start_dt + datetime.timedelta(days=1) - datetime.timedelta(microseconds=1)
    elif p in ("this_week", "weekly"):
        start_dt = (now_ist - datetime.timedelta(days=now_ist.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
    elif p in ("last_week",):
        start_of_this_week = (now_ist - datetime.timedelta(days=now_ist.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
        start_dt = start_of_this_week - datetime.timedelta(days=7)
        end_dt = start_of_this_week - datetime.timedelta(microseconds=1)
    elif p in ("this_month", "monthly"):
        start_dt = now_ist.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    elif p in ("last_month",):
        first_day_this_month = now_ist.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        end_dt = first_day_this_month - datetime.timedelta(microseconds=1)
        start_dt = end_dt.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    elif p in ("7d", "last_7_days", "7_days"):
        start_dt = now_ist - datetime.timedelta(days=7)
    elif p in ("30d", "last_30_days", "30_days"):
        start_dt = now_ist - datetime.timedelta(days=30)
    elif p in ("90d", "last_90_days", "90_days"):
        start_dt = now_ist - datetime.timedelta(days=90)
    elif p in ("365d", "1y", "yearly", "year", "academic_year"):
        start_dt = now_ist - datetime.timedelta(days=365)
    elif p in ("all", "all_time", "lifetime"):
        start_dt = now_ist - datetime.timedelta(days=365 * 3)
    elif p == "custom" and custom_start and custom_end:
        try:
            start_dt = datetime.datetime.fromisoformat(custom_start.replace('Z', '+00:00')).astimezone(IST_TZ)
            end_dt = datetime.datetime.fromisoformat(custom_end.replace('Z', '+00:00')).astimezone(IST_TZ)
        except Exception:
            start_dt = now_ist - datetime.timedelta(days=30)
    else: 
        start_dt = now_ist - datetime.timedelta(days=30)
        
    return start_dt.astimezone(UTC_TZ), end_dt.astimezone(UTC_TZ)

def _filtered_students(
    db: Session, 
    dept_id: Optional[int], 
    year_level: Optional[str],
    batch: Optional[str] = None,
    current_user: Optional[User] = None
) -> List[Student]:
    query = db.query(Student).filter((Student.is_active == True) | (Student.is_active.is_(None)))
    
    if dept_id:
        query = query.filter(Student.department_id == dept_id)
    if year_level and year_level.upper() not in ("", "ALL"):
        query = query.filter(func.upper(Student.year_level) == year_level.upper().replace(" YEAR", ""))
    if batch and batch.upper() not in ("", "ALL"):
        query = query.filter(Student.batch == batch)
        
    if current_user:
        query = apply_role_based_student_filter(query, current_user, db)
        
    return query.all()

@router.get("/dashboard")
def get_analytics_dashboard(
    period: str = Query("30d"),
    custom_start: Optional[str] = None,
    custom_end: Optional[str] = None,
    dept_id: Optional[int] = None,
    year_level: Optional[str] = None,
    batch: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user_optional)
):
    start_dt, end_dt = resolve_date_range(period, custom_start, custom_end)
    
    # 1. Base query for authorized students
    from backend.constants import get_test_student_exclusion_clauses
    base_student_query = db.query(Student.id).filter(
        (Student.is_active == True) | (Student.is_active.is_(None)),
        *get_test_student_exclusion_clauses(Student),
    )
    if dept_id:
        base_student_query = base_student_query.filter(Student.department_id == dept_id)
    if year_level and year_level.upper() not in ("", "ALL"):
        base_student_query = base_student_query.filter(func.upper(Student.year_level) == year_level.upper().replace(" YEAR", ""))
    if batch and batch.upper() not in ("", "ALL"):
        base_student_query = base_student_query.filter(Student.batch == batch)
        
    if current_user:
        base_student_query = apply_role_based_student_filter(base_student_query, current_user, db)
        
    student_subquery = base_student_query.subquery()
    
    # Check if there are any students to avoid expensive subqueries if empty
    student_count = db.query(func.count(student_subquery.c.id)).scalar()
    if not student_count or student_count == 0:
        return {"error": "No students found in scope", "data": None}
    
    # 2. Daily Trend Aggregation using PostgreSQL GROUP BY
    date_col = func.date(StudentStatSnapshot.captured_at).label("date")
    trend_aggregates = db.query(
        date_col,
        func.avg(StudentStatSnapshot.contest_rating).label("avg_rating"),
        func.avg(StudentStatSnapshot.total_solved).label("avg_solved")
    ).filter(
        StudentStatSnapshot.student_id.in_(db.query(student_subquery.c.id)),
        StudentStatSnapshot.captured_at >= start_dt,
        StudentStatSnapshot.captured_at <= end_dt
    ).group_by(date_col).order_by(date_col.asc()).all()

    # Map database aggregated rows into a lookup dictionary
    db_map = {}
    for row in trend_aggregates:
        r_val = round(float(row.avg_rating), 1) if row.avg_rating is not None and float(row.avg_rating) > 0 else None
        s_val = round(float(row.avg_solved), 1) if row.avg_solved is not None and float(row.avg_solved) > 0 else None
        db_map[str(row.date)] = {"avg_rating": r_val, "avg_solved": s_val}

    # Generate continuous date list from start_dt to end_dt (only carry forward observed snapshots; do not invent pre-snapshot days)
    start_date = start_dt.date()
    end_date = end_dt.date()
    total_days = max(1, (end_date - start_date).days + 1)
    daily_dates = [start_date + datetime.timedelta(days=i) for i in range(total_days)]

    trend_data = []
    last_rating = None
    last_solved = None

    for d in daily_dates:
        d_str = d.strftime("%Y-%m-%d")
        item = db_map.get(d_str)

        r_val = item["avg_rating"] if item and item["avg_rating"] is not None else None
        s_val = item["avg_solved"] if item and item["avg_solved"] is not None else None

        if r_val is not None:
            last_rating = r_val
        elif last_rating is not None:
            r_val = last_rating

        if s_val is not None:
            last_solved = s_val
        elif last_solved is not None:
            s_val = last_solved

        trend_data.append({
            "date": d_str,
            "avg_rating": r_val,
            "avg_solved": s_val
        })


    # 3. Overall Difficulty & Submission Stats Aggregation
    stats_aggregate = db.query(
        func.sum(LeetCodeProfileStats.easy_solved).label("easy"),
        func.sum(LeetCodeProfileStats.medium_solved).label("medium"),
        func.sum(LeetCodeProfileStats.hard_solved).label("hard")
    ).join(
        student_subquery, LeetCodeProfileStats.student_id == student_subquery.c.id
    ).first()

    current_easy = int(stats_aggregate.easy or 0) if stats_aggregate else 0
    current_medium = int(stats_aggregate.medium or 0) if stats_aggregate else 0
    current_hard = int(stats_aggregate.hard or 0) if stats_aggregate else 0
    
    difficulty_distribution = [
        {"name": "Easy", "value": current_easy},
        {"name": "Medium", "value": current_medium},
        {"name": "Hard", "value": current_hard}
    ]
    
    total_solved = current_easy + current_medium + current_hard
    # Compute real total_submissions from LeetCodeActivity calendars for scoped students (never synthetic 1.42x)
    total_submissions = 0
    try:
        cal_rows = db.query(LeetCodeActivity.submission_calendar_json).join(
            student_subquery, LeetCodeActivity.student_id == student_subquery.c.id
        ).all()
        for (cal_json,) in cal_rows:
            if not cal_json:
                continue
            try:
                cal_obj = json.loads(cal_json) if isinstance(cal_json, str) else cal_json
                if isinstance(cal_obj, dict):
                    total_submissions += sum(int(v) for v in cal_obj.values() if str(v).isdigit() or isinstance(v, (int, float)))
            except Exception:
                continue
    except Exception:
        total_submissions = 0
    acceptance_rate = round((total_solved / total_submissions) * 100, 1) if total_submissions > 0 else 0.0

    return {
        "trend_data": trend_data,
        "difficulty_distribution": difficulty_distribution,
        "acceptance_rate": acceptance_rate,
        "total_submissions": total_submissions,
        "total_solved": total_solved
    }
@router.get("/compare-students")
def get_analytics_compare_students(
    ids: str = Query(..., description="Comma-separated student IDs, reg_no, or usernames"),
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user_optional)
):
    """
    Compares one or more students by ID, register number, or LeetCode username.
    Returns statistical metrics and personalized AI focus insights for each student.
    """
    if not ids or not ids.strip():
        return []

    raw_ids = [s.strip() for s in ids.split(",") if s.strip()]
    if not raw_ids:
        return []

    from backend.services.authorization_service import is_user_global_admin, resolve_canonical_cache_scope
    bind_id = id(db.get_bind()) if hasattr(db, "get_bind") else 0
    if not current_user or not isinstance(current_user, User):
        cmp_scope = f"{bind_id}:public"
    elif is_user_global_admin(current_user):
        cmp_scope = f"{bind_id}:global_admin"
    else:
        cmp_scope = f"{bind_id}:{resolve_canonical_cache_scope(db, current_user)}"
    cmp_cache_key = f"compare_students_v2:{cmp_scope}:{','.join(r.lower() for r in raw_ids)}"
    cached_cmp = cache.get(cmp_cache_key)
    if cached_cmp is not None:
        return cached_cmp

    from sqlalchemy.orm import joinedload

    results = []
    for raw_id in raw_ids:
        query = db.query(Student).options(
            joinedload(Student.stats),
            joinedload(Student.department),
            joinedload(Student.lc_contest_standing),
        )
        if raw_id.isdigit():
            st = query.filter(
                or_(
                    Student.id == int(raw_id),
                    Student.reg_no == raw_id,
                    Student.username.ilike(raw_id)
                )
            ).first()
        else:
            st = query.filter(
                or_(
                    Student.reg_no.ilike(raw_id),
                    Student.username.ilike(raw_id),
                    Student.primary_leetcode_id.ilike(raw_id)
                )
            ).first()

        if not st:
            continue

        if current_user and isinstance(current_user, User):
            authorized_query = apply_role_based_student_filter(db.query(Student.id).filter(Student.id == st.id), current_user, db)
            if not authorized_query.first():
                continue

        stats = st.stats
        total_solved = stats.total_solved if stats and stats.total_solved is not None else 0
        easy_solved = stats.easy_solved if stats and stats.easy_solved is not None else 0
        medium_solved = stats.medium_solved if stats and stats.medium_solved is not None else 0
        hard_solved = stats.hard_solved if stats and stats.hard_solved is not None else 0
        raw_cr = stats.contest_rating if stats else None
        contest_row = getattr(st, "lc_contest_standing", None)
        attended_cnt = contest_row.attended_count if contest_row and contest_row.attended_count is not None else getattr(st, "contests_attended", None)
        cr_valid = resolve_authentic_contest_rating(
            raw_cr,
            attended_contests=attended_cnt,
            contest_sync_status=getattr(stats, "contest_sync_status", None) if stats else None,
            status=getattr(stats, "sync_status", None) if stats else None,
        )
        contest_rating = int(round(cr_valid)) if cr_valid is not None else None

        topic_rows = (
            db.query(LeetCodeTopicStats)
            .filter(LeetCodeTopicStats.student_id == st.id)
            .order_by(LeetCodeTopicStats.problems_solved.desc())
            .all()
        )
        # Lazy live hydration from LeetCode tagProblemCounts if a valid active student lacks DB topic rows
        lc_handle = (st.username or st.primary_leetcode_id or "").strip()
        is_profile_invalid = bool(
            stats and (
                getattr(stats, "sync_status", None) in ("invalid_username", "invalid_profile")
                or getattr(stats, "status", None) in ("INVALID_USERNAME", "INVALID_PROFILE", "404_NOT_FOUND")
                or getattr(stats, "error_code", None) in ("PROFILE_NOT_FOUND", "INVALID_USERNAME")
            )
        )
        if not topic_rows and not is_profile_invalid and lc_handle and total_solved > 0:
            from backend.services.live_sync_service import fetch_and_persist_topic_stats_sync
            if fetch_and_persist_topic_stats_sync(db, st.id, lc_handle) > 0:
                topic_rows = (
                    db.query(LeetCodeTopicStats)
                    .filter(LeetCodeTopicStats.student_id == st.id)
                    .order_by(LeetCodeTopicStats.problems_solved.desc())
                    .all()
                )

        topics_list = [
            {
                "topic_slug": t.topic_slug,
                "topic_name": t.topic_name or (t.topic_slug or "").replace("-", " ").title(),
                "problems_solved": t.problems_solved or 0,
            }
            for t in topic_rows
            if (t.problems_solved or 0) > 0
        ]

        from backend.insights import build_authentic_topic_insights
        insights_payload = build_authentic_topic_insights(
            total_solved=total_solved,
            easy_solved=easy_solved,
            medium_solved=medium_solved,
            hard_solved=hard_solved,
            contest_rating=contest_rating,
            topic_rows=topic_rows,
        )

        contest_rank_val = getattr(stats, "contest_global_ranking", None) if (stats and contest_rating is not None) else None
        site_rank_val = getattr(stats, "public_profile_ranking", None) if stats else None

        results.append({
            "student_id": st.id,
            "id": st.id,
            "name": st.name,
            "reg_no": st.reg_no,
            "username": st.username or st.primary_leetcode_id,
            "department": st.department.name if st.department else None,
            "year_level": coerce_year_roman(st.year_level, st.reg_no, default="III"),
            "stats": {
                "total_solved": total_solved,
                "easy_solved": easy_solved,
                "medium_solved": medium_solved,
                "hard_solved": hard_solved,
                "contest_rating": contest_rating,
                "contest_rank": contest_rank_val,
                "site_rank": site_rank_val,
                "global_rank": contest_rank_val if contest_rank_val is not None else site_rank_val
            },
            "topics": topics_list[:10],
            "insights": insights_payload
        })

    cache.set(cmp_cache_key, results, ttl_seconds=180, tags=["students", "analytics"])
    return results

@router.get("/compare-period")
def get_analytics_compare_period(
    period: str = Query("this_week"),
    custom_start: Optional[str] = None,
    custom_end: Optional[str] = None,
    dept_id: Optional[int] = None,
    year_level: Optional[str] = None,
    batch: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user_optional)
):
    current_start, current_end = resolve_date_range(period, custom_start, custom_end)
    duration = current_end - current_start
    prev_start = current_start - duration
    prev_end = current_start - datetime.timedelta(microseconds=1)

    # 1. Base query for authorized students
    from backend.constants import get_test_student_exclusion_clauses
    base_student_query = db.query(Student.id).filter(
        (Student.is_active == True) | (Student.is_active.is_(None)),
        *get_test_student_exclusion_clauses(Student),
    )
    if dept_id:
        base_student_query = base_student_query.filter(Student.department_id == dept_id)
    if year_level and year_level.upper() not in ("", "ALL"):
        base_student_query = base_student_query.filter(func.upper(Student.year_level) == year_level.upper().replace(" YEAR", ""))
    if batch and batch.upper() not in ("", "ALL"):
        base_student_query = base_student_query.filter(Student.batch == batch)

    if current_user:
        base_student_query = apply_role_based_student_filter(base_student_query, current_user, db)

    student_subquery = base_student_query.subquery()

    # Aggregate for current period
    current_agg = db.query(
        func.avg(StudentStatSnapshot.contest_rating).label("avg_rating"),
        func.sum(StudentStatSnapshot.delta_total).label("solved_delta")
    ).filter(
        StudentStatSnapshot.student_id.in_(db.query(student_subquery.c.id)),
        StudentStatSnapshot.captured_at >= current_start,
        StudentStatSnapshot.captured_at <= current_end
    ).first()

    # Aggregate for previous period
    prev_agg = db.query(
        func.avg(StudentStatSnapshot.contest_rating).label("avg_rating"),
        func.sum(StudentStatSnapshot.delta_total).label("solved_delta")
    ).filter(
        StudentStatSnapshot.student_id.in_(db.query(student_subquery.c.id)),
        StudentStatSnapshot.captured_at >= prev_start,
        StudentStatSnapshot.captured_at <= prev_end
    ).first()

    return {
        "current_period": {
            "start": current_start,
            "end": current_end,
            "avg_rating": round(current_agg.avg_rating, 1) if current_agg and current_agg.avg_rating else 0,
            "solved_growth": int(current_agg.solved_delta) if current_agg and current_agg.solved_delta else 0
        },
        "previous_period": {
            "start": prev_start,
            "end": prev_end,
            "avg_rating": round(prev_agg.avg_rating, 1) if prev_agg and prev_agg.avg_rating else 0,
            "solved_growth": int(prev_agg.solved_delta) if prev_agg and prev_agg.solved_delta else 0
        }
    }

@router.get("/student/{student_id}")
def get_individual_analytics(
    student_id: int,
    period: str = Query("30d"),
    custom_start: Optional[str] = None,
    custom_end: Optional[str] = None,
    refresh: bool = Query(False),
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user_optional)
):
    student = db.query(Student).filter(Student.id == student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found")

    if current_user:
        try:
            q = db.query(Student).filter(Student.id == student_id)
            q = apply_role_based_student_filter(q, current_user, db)
            if not q.first():
                raise HTTPException(status_code=403, detail="Not authorized to view this student")
        except HTTPException:
            raise
        except Exception:
            raise HTTPException(status_code=403, detail="Not authorized")

    refresh_error = None
    if refresh:
        try:
            from backend.services.live_sync_service import sync_single_student
            sync_res = sync_single_student(student_id, db, force_refresh=True)
            if isinstance(sync_res, dict) and sync_res.get("status") == "error":
                refresh_error = sync_res.get("message") or "Live refresh failed"
            db.expire_all()
            student = db.query(Student).filter(Student.id == student_id).first() or student
        except Exception as exc:
            refresh_error = str(exc)

    start_dt, end_dt = resolve_date_range(period, custom_start, custom_end)
    start_date = start_dt.astimezone(IST_TZ).date()
    end_date = end_dt.astimezone(IST_TZ).date()
    today_ist = datetime.datetime.now(IST_TZ).date()

    profile_stats = student.stats
    current_easy = int(profile_stats.easy_solved) if (profile_stats and profile_stats.easy_solved is not None) else 0
    current_medium = int(profile_stats.medium_solved) if (profile_stats and profile_stats.medium_solved is not None) else 0
    current_hard = int(profile_stats.hard_solved) if (profile_stats and profile_stats.hard_solved is not None) else 0
    diff_sum = current_easy + current_medium + current_hard
    raw_total = int(profile_stats.total_solved) if (profile_stats and profile_stats.total_solved is not None) else 0
    current_solved = raw_total if raw_total > 0 else diff_sum
    diff_sum_valid = (diff_sum == current_solved) if current_solved > 0 else True
    raw_rating = profile_stats.contest_rating if profile_stats else None
    current_rating = round(float(raw_rating), 1) if (raw_rating is not None and float(raw_rating) > 0) else None

    # 1. Parse activity / submission calendar (LeetCode calendar timestamps are UTC midnight)
    act_row = db.query(LeetCodeActivity).filter(LeetCodeActivity.student_id == student_id).first()
    cal_dict: Dict[str, int] = {}
    if act_row and act_row.submission_calendar_json:
        try:
            raw_cal = json.loads(act_row.submission_calendar_json) if isinstance(act_row.submission_calendar_json, str) else act_row.submission_calendar_json
            if isinstance(raw_cal, dict):
                for ts, cnt in raw_cal.items():
                    try:
                        d_str = datetime.datetime.fromtimestamp(int(ts), tz=datetime.timezone.utc).strftime("%Y-%m-%d")
                        cal_dict[d_str] = cal_dict.get(d_str, 0) + max(0, int(cnt))
                    except Exception:
                        continue
        except Exception:
            pass

    cal_total_subs = sum(cal_dict.values()) if cal_dict else 0
    active_dates_sorted = sorted(d for d, cnt in cal_dict.items() if cnt > 0)
    last_active_date = active_dates_sorted[-1] if active_dates_sorted else None
    days_since_last_active = None
    if last_active_date:
        try:
            days_since_last_active = max(0, (today_ist - datetime.date.fromisoformat(last_active_date)).days)
        except Exception:
            days_since_last_active = None

    # 2. Get contest history (chronological order, deduplicated & enriched)
    from backend.services.canonical_contest_engine import get_contest_sort_timestamp, derive_contest_datetime
    contests_raw = db.query(LeetCodeContestRatingHistory).filter(
        LeetCodeContestRatingHistory.student_id == student_id,
        or_(
            LeetCodeContestRatingHistory.attended == True,
            LeetCodeContestRatingHistory.problems_solved > 0,
            LeetCodeContestRatingHistory.rating_after.isnot(None)
        )
    ).all()
    contests_raw.sort(key=get_contest_sort_timestamp)

    dedup_contests: Dict[str, LeetCodeContestRatingHistory] = {}
    for c in contests_raw:
        key = (c.contest_name or f"contest_{c.id}").lower().strip()
        existing = dedup_contests.get(key)
        if not existing:
            dedup_contests[key] = c
        else:
            existing_score = (1 if existing.attended else 0, existing.problems_solved or 0, 1 if existing.contest_rank else 0)
            new_score = (1 if c.attended else 0, c.problems_solved or 0, 1 if c.contest_rank else 0)
            if new_score >= existing_score:
                dedup_contests[key] = c

    contest_events = []
    prev_c_rating: Optional[float] = None
    for c in dedup_contests.values():
        c_dt = c.contest_start_time or derive_contest_datetime(c.contest_name) or c.created_at
        c_date = c_dt.strftime("%Y-%m-%d") if c_dt else None
        if not c_date:
            continue
        r_after = round(float(c.rating_after), 1) if (c.rating_after is not None and float(c.rating_after) > 0) else None
        r_change = round(r_after - prev_c_rating, 1) if (r_after is not None and prev_c_rating is not None) else None
        if r_after is not None:
            prev_c_rating = r_after

        c_name = c.contest_name or "Weekly Contest"
        short_name = (
            c_name.replace("Weekly Contest ", "W")
            .replace("Biweekly Contest ", "BW")
            .replace("Weekly ", "W")
            .replace("Biweekly ", "BW")
            .strip()
        )
        contest_events.append({
            "date": c_date,
            "name": c_name,
            "short_name": short_name,
            "rating": r_after,
            "rating_change": r_change,
            "rank": c.contest_rank if (c.contest_rank and c.contest_rank > 0) else None,
            "solved": c.problems_solved or 0,
            "total_problems": c.total_problems or 4,
            "attended": bool(c.attended),
        })

    # Reconcile current_rating with latest rated contest if profile_stats rating is stale/missing
    rated_events = [c for c in contest_events if c["rating"] is not None and c["rating"] > 0]
    if rated_events and current_rating is None:
        current_rating = rated_events[-1]["rating"]

    start_str = start_date.strftime("%Y-%m-%d")
    end_str = end_date.strftime("%Y-%m-%d")

    period_rated = [c for c in rated_events if start_str <= c["date"] <= end_str]
    if len(period_rated) >= 2:
        rating_trend = period_rated
        rating_scope = "period"
    elif rated_events:
        rating_trend = rated_events[-12:]
        rating_scope = "recent_fallback"
    else:
        rating_trend = []
        rating_scope = "none"

    period_contests = [c for c in contest_events if start_str <= c["date"] <= end_str]
    if len(period_contests) >= 2:
        contest_data = period_contests
        contest_scope = "period"
    elif contest_events:
        contest_data = contest_events[-10:]
        contest_scope = "recent_fallback"
    else:
        contest_data = []
        contest_scope = "none"

    # 3. Retrieve verified snapshots & filter out prior-account resets
    all_snapshots = db.query(StudentStatSnapshot).filter(
        StudentStatSnapshot.student_id == student_id,
        StudentStatSnapshot.total_solved.isnot(None)
    ).order_by(StudentStatSnapshot.captured_at.asc()).all()

    reset_idx = 0
    for idx, s in enumerate(all_snapshots):
        s_tot = int(s.total_solved or 0)
        if current_solved > 0 and s_tot > current_solved * 1.5 and (s_tot - current_solved) > 30:
            reset_idx = idx + 1
    clean_snapshots = all_snapshots[reset_idx:]

    anchor_map: Dict[datetime.date, Dict[str, Any]] = {}
    for s in clean_snapshots:
        if not s.captured_at:
            continue
        cap_dt = s.captured_at if s.captured_at.tzinfo else s.captured_at.replace(tzinfo=UTC_TZ)
        s_date = min(today_ist, cap_dt.astimezone(IST_TZ).date())
        s_tot = int(s.total_solved or 0)
        anchor_map[s_date] = {
            "total": s_tot,
            "easy": int(s.easy_solved) if s.easy_solved is not None else None,
            "medium": int(s.medium_solved) if s.medium_solved is not None else None,
            "hard": int(s.hard_solved) if s.hard_solved is not None else None,
            "rating": round(float(s.contest_rating), 1) if (s.contest_rating and float(s.contest_rating) > 0) else None,
        }

    # Always anchor today with live profile stats
    anchor_map[today_ist] = {
        "total": current_solved,
        "easy": current_easy,
        "medium": current_medium,
        "hard": current_hard,
        "rating": current_rating,
    }

    # 4. Build accurate daily trajectory across [sim_start .. sim_end]
    # Cover at least 21 days before today_ist so rolling Weekly Cadence Benchmark is independent of selected period
    sim_start = min(start_date - datetime.timedelta(days=1), today_ist - datetime.timedelta(days=20))
    sim_end = max(end_date, today_ist)
    total_sim_days = max(1, (sim_end - sim_start).days + 1)
    sim_dates = [sim_start + datetime.timedelta(days=i) for i in range(total_sim_days)]

    e_ratio = current_easy / max(1, current_solved) if current_solved else 0.4
    m_ratio = current_medium / max(1, current_solved) if current_solved else 0.4
    h_ratio = current_hard / max(1, current_solved) if current_solved else 0.2

    def _split_diff(tot_val: int) -> Tuple[int, int, int]:
        re = int(round(tot_val * e_ratio))
        rm = int(round(tot_val * m_ratio))
        rh = max(0, tot_val - re - rm)
        return re, rm, rh

    anchor_dates = sorted(anchor_map.keys())
    daily_solved_map: Dict[datetime.date, Tuple[int, int, int, int]] = {}

    first_anchor_date = anchor_dates[0]
    first_anchor = anchor_map[first_anchor_date]

    # Segment before first anchor (if sim_start < first_anchor_date)
    if sim_start < first_anchor_date:
        pre_dates = [d for d in sim_dates if d < first_anchor_date]
        pre_subs = sum(cal_dict.get(d.strftime("%Y-%m-%d"), 0) for d in pre_dates)
        solve_ratio = min(1.0, max(0.25, current_solved / max(1, cal_total_subs))) if cal_total_subs > 0 else 0.65
        est_pre_delta = min(first_anchor["total"], int(round(pre_subs * solve_ratio)))
        base_tot = max(0, first_anchor["total"] - est_pre_delta)
        acc = 0
        for d in pre_dates:
            acc += cal_dict.get(d.strftime("%Y-%m-%d"), 0)
            tot_d = base_tot + (int(round((acc / pre_subs) * est_pre_delta)) if pre_subs > 0 else 0)
            re, rm, rh = _split_diff(tot_d)
            daily_solved_map[d] = (tot_d, re, rm, rh)

    # First anchor day itself
    fa_tot = first_anchor["total"]
    if first_anchor["easy"] is not None and first_anchor["medium"] is not None and first_anchor["hard"] is not None:
        daily_solved_map[first_anchor_date] = (fa_tot, first_anchor["easy"], first_anchor["medium"], first_anchor["hard"])
    else:
        re, rm, rh = _split_diff(fa_tot)
        daily_solved_map[first_anchor_date] = (fa_tot, re, rm, rh)

    # Piecewise interpolation between consecutive verified anchors
    for idx in range(len(anchor_dates) - 1):
        d_a = anchor_dates[idx]
        d_b = anchor_dates[idx + 1]
        a_info = anchor_map[d_a]
        b_info = anchor_map[d_b]

        a_tot = a_info["total"]
        b_tot = b_info["total"]
        a_e, a_m, a_h = daily_solved_map.get(d_a, (a_tot, *_split_diff(a_tot)))[1:]
        if b_info["easy"] is not None and b_info["medium"] is not None and b_info["hard"] is not None:
            b_e, b_m, b_h = b_info["easy"], b_info["medium"], b_info["hard"]
        else:
            b_e, b_m, b_h = _split_diff(b_tot)

        seg_days = (d_b - d_a).days
        seg_dates = [d_a + datetime.timedelta(days=step) for step in range(1, seg_days + 1)]
        seg_subs = sum(cal_dict.get(d.strftime("%Y-%m-%d"), 0) for d in seg_dates)

        acc_seg = 0
        for d in seg_dates:
            d_str = d.strftime("%Y-%m-%d")
            acc_seg += cal_dict.get(d_str, 0)
            if d == d_b:
                daily_solved_map[d] = (b_tot, b_e, b_m, b_h)
            elif seg_subs > 0:
                frac = acc_seg / seg_subs
                tot_d = int(round(a_tot + (b_tot - a_tot) * frac))
                e_d = int(round(a_e + (b_e - a_e) * frac))
                m_d = int(round(a_m + (b_m - a_m) * frac))
                h_d = max(0, tot_d - e_d - m_d)
                daily_solved_map[d] = (tot_d, e_d, m_d, h_d)
            else:
                # Zero submissions recorded in this segment -> hold prior verified level until anchor date
                daily_solved_map[d] = (a_tot, a_e, a_m, a_h)

    # Forward-fill beyond today_ist if end_date > today_ist
    last_anchor_d = anchor_dates[-1]
    last_tuple = daily_solved_map[last_anchor_d]
    for d in sim_dates:
        if d > last_anchor_d:
            daily_solved_map[d] = last_tuple

    def get_rating_as_of(d_str: str) -> Optional[float]:
        valid_c = [c for c in contest_events if c["date"] <= d_str and c["rating"]]
        if valid_c:
            return valid_c[-1]["rating"]
        return current_rating

    # 5. Slice requested period [start_date .. end_date]
    num_days = max(1, (end_date - start_date).days + 1)
    period_dates = [start_date + datetime.timedelta(days=i) for i in range(num_days)]

    trend_data = []
    activity_data = []
    for d in period_dates:
        d_str = d.strftime("%Y-%m-%d")
        daily_subs = cal_dict.get(d_str, 0)
        tot_d, e_d, m_d, h_d = daily_solved_map.get(d, (current_solved, current_easy, current_medium, current_hard))
        activity_data.append({"date": d_str, "submissions": daily_subs})
        trend_data.append({
            "date": d_str,
            "rating": get_rating_as_of(d_str),
            "total_solved": tot_d,
            "easy": e_d,
            "medium": m_d,
            "hard": h_d,
            "submissions": daily_subs
        })

    if trend_data and end_date >= today_ist:
        trend_data[-1]["total_solved"] = current_solved
        trend_data[-1]["easy"] = current_easy
        trend_data[-1]["medium"] = current_medium
        trend_data[-1]["hard"] = current_hard
        if current_rating is not None:
            trend_data[-1]["rating"] = current_rating

    day_before_start = start_date - datetime.timedelta(days=1)
    before_tot, before_e, before_m, before_h = daily_solved_map.get(
        day_before_start,
        (trend_data[0]["total_solved"], trend_data[0]["easy"], trend_data[0]["medium"], trend_data[0]["hard"]) if trend_data else (current_solved, current_easy, current_medium, current_hard)
    )
    end_tot = trend_data[-1]["total_solved"] if trend_data else current_solved
    end_e = trend_data[-1]["easy"] if trend_data else current_easy
    end_m = trend_data[-1]["medium"] if trend_data else current_medium
    end_h = trend_data[-1]["hard"] if trend_data else current_hard

    solved_in_period = max(0, end_tot - before_tot)
    easy_in_period = max(0, end_e - before_e)
    medium_in_period = max(0, end_m - before_m)
    hard_in_period = max(0, end_h - before_h)
    submissions_in_period = sum(d["submissions"] for d in activity_data)
    active_days_in_period = sum(1 for d in activity_data if d["submissions"] > 0)

    # 6. Rolling Weekly Cadence Benchmark (Past 7 days vs previous 7 days ending today_ist)
    val_today = daily_solved_map.get(today_ist, (current_solved, 0, 0, 0))[0]
    val_7d_ago = daily_solved_map.get(today_ist - datetime.timedelta(days=7), (val_today, 0, 0, 0))[0]
    val_14d_ago = daily_solved_map.get(today_ist - datetime.timedelta(days=14), (val_7d_ago, 0, 0, 0))[0]

    this_week_solved = max(0, val_today - val_7d_ago)
    last_week_solved = max(0, val_7d_ago - val_14d_ago)

    this_week_subs = sum(cal_dict.get((today_ist - datetime.timedelta(days=i)).strftime("%Y-%m-%d"), 0) for i in range(7))
    last_week_subs = sum(cal_dict.get((today_ist - datetime.timedelta(days=7 + i)).strftime("%Y-%m-%d"), 0) for i in range(7))

    diff = this_week_solved - last_week_solved
    if last_week_solved == 0:
        percent = 100.0 if this_week_solved > 0 else 0.0
    else:
        percent = round((diff / last_week_solved) * 100, 1)

    week_comparison = {
        "thisWeek": this_week_solved,
        "lastWeek": last_week_solved,
        "diff": diff,
        "percent": percent,
        "thisWeekSubmissions": this_week_subs,
        "lastWeekSubmissions": last_week_subs,
        "windowStart": (today_ist - datetime.timedelta(days=6)).strftime("%Y-%m-%d"),
        "windowEnd": today_ist.strftime("%Y-%m-%d"),
    }

    # 7. Validation & freshness metadata for staff clarity
    now_utc = datetime.datetime.now(UTC_TZ)
    last_synced_dt = getattr(profile_stats, "last_successful_sync", None) or getattr(profile_stats, "last_verified_at", None)
    contest_verified_dt = getattr(profile_stats, "contest_last_verified_at", None)
    if last_synced_dt and not last_synced_dt.tzinfo:
        last_synced_dt = last_synced_dt.replace(tzinfo=UTC_TZ)
    if contest_verified_dt and not contest_verified_dt.tzinfo:
        contest_verified_dt = contest_verified_dt.replace(tzinfo=UTC_TZ)

    is_stale = True
    if last_synced_dt:
        is_stale = (now_utc - last_synced_dt).total_seconds() > 24 * 3600

    # Also mark contest data stale if contest verification lags >7 days behind last sync
    contest_stale = False
    if contest_verified_dt is None and rated_events:
        contest_stale = True
    elif contest_verified_dt and last_synced_dt and (last_synced_dt - contest_verified_dt).total_seconds() > 7 * 24 * 3600:
        contest_stale = True

    active_days_total = (getattr(act_row, "total_active_days", None) or getattr(profile_stats, "active_days", None) or len(active_dates_sorted))
    max_streak = (getattr(act_row, "longest_streak", None) or getattr(profile_stats, "max_streak", None) or 0)
    current_streak = getattr(act_row, "current_streak", None) or 0

    sync_status_val = getattr(profile_stats, "sync_status", None) or "unknown"
    val_status = getattr(profile_stats, "validation_status", None) or "unknown"
    if not student.username:
        val_status = "pending_username"

    validation = {
        "status": val_status,
        "sync_status": sync_status_val,
        "is_verified": (val_status == "verified" and sync_status_val == "success"),
        "is_stale": is_stale,
        "contest_stale": contest_stale,
        "username": student.username,
        "last_synced_at": last_synced_dt.isoformat() if last_synced_dt else None,
        "contest_last_verified_at": contest_verified_dt.isoformat() if contest_verified_dt else None,
        "last_active_date": last_active_date,
        "days_since_last_active": days_since_last_active,
        "diff_sum_valid": diff_sum_valid,
        "refresh_error": refresh_error,
        "period_start": start_str,
        "period_end": end_str,
        "rating_scope": rating_scope,
        "contest_scope": contest_scope,
        "solved_in_period": solved_in_period,
        "easy_in_period": easy_in_period,
        "medium_in_period": medium_in_period,
        "hard_in_period": hard_in_period,
        "submissions_in_period": submissions_in_period,
        "active_days_in_period": active_days_in_period,
        "data_sources": {
            "has_calendar": bool(cal_dict),
            "calendar_days": len(cal_dict),
            "snapshot_count": len(clean_snapshots),
            "contest_count": len(contest_events),
        }
    }

    return {
        "trend_data": trend_data,
        "rating_trend": rating_trend,
        "activity_data": activity_data,
        "contest_data": contest_data,
        "week_comparison": week_comparison,
        "validation": validation,
        "current_stats": {
            "total_solved": current_solved,
            "easy": current_easy,
            "medium": current_medium,
            "hard": current_hard,
            "rating": current_rating,
            "contest_global_ranking": getattr(profile_stats, "contest_global_ranking", None),
            "public_profile_ranking": getattr(profile_stats, "public_profile_ranking", None),
            "active_days": active_days_total,
            "max_streak": max_streak,
            "current_streak": current_streak,
            "calendar_submissions_1y": cal_total_subs,
            "total_submissions": cal_total_subs,
            "acceptance_rate": min(100.0, round((current_solved / cal_total_subs) * 100, 1)) if cal_total_subs > current_solved else None,
        }
    }

@router.get("/department-comparison")
def get_department_comparison(
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user_optional)
):
    from backend.services.authorization_service import is_user_global_admin, resolve_canonical_cache_scope
    bind_id = id(db.get_bind()) if hasattr(db, "get_bind") else 0
    if not current_user or is_user_global_admin(current_user):
        user_key = f"dept_comp_v5:{bind_id}:global"
    else:
        user_key = f"dept_comp_v5:{bind_id}:{resolve_canonical_cache_scope(db, current_user)}"
    
    def _compute():
        from backend.constants import is_production_department, get_test_student_exclusion_clauses
        from backend.services.weekly_session_resolver import (
            CONTEST_ATTENDED_STATUSES,
            resolve_latest_attended_contest_session,
        )
        departments = db.query(Department).filter(
            ~Department.code.ilike('%test%'),
            ~Department.name.ilike('%test%')
        ).all()

        if current_user:
            from backend.services.authorization_service import is_user_global_admin, resolve_user_report_department_scope
            if not is_user_global_admin(current_user):
                auth_ids, _ = resolve_user_report_department_scope(db, current_user)
                if auth_ids:
                    departments = [d for d in departments if d.id in auth_ids]
                else:
                    departments = []

        departments = [
            d for d in departments 
            if is_production_department(str(d.code or ""), str(d.name or ""))
        ]

        target_session, target_c_num = resolve_latest_attended_contest_session(db)
        attended_student_ids = set()
        if target_session:
            pub_att_rows = db.query(WeeklyPublicResult.student_id).filter(
                WeeklyPublicResult.session_id == target_session.id,
                or_(
                    WeeklyPublicResult.participation_status.in_(CONTEST_ATTENDED_STATUSES),
                    WeeklyPublicResult.total_contest_solved > 0,
                ),
            ).all()
            attended_student_ids.update(r[0] for r in pub_att_rows if r[0] is not None)

            vir_att_rows = db.query(WeeklyVirtualResult.student_id).filter(
                WeeklyVirtualResult.session_id == target_session.id,
                or_(
                    WeeklyVirtualResult.participation_status.in_(("VIRTUAL", "VIRTUAL_ATTENDED")),
                    WeeklyVirtualResult.total_contest_solved > 0,
                ),
            ).all()
            attended_student_ids.update(r[0] for r in vir_att_rows if r[0] is not None)

        if target_c_num:
            hist_att_rows = db.query(LeetCodeContestRatingHistory.student_id).filter(
                or_(
                    LeetCodeContestRatingHistory.contest_name == f"Weekly Contest {target_c_num}",
                    LeetCodeContestRatingHistory.contest_name == f"Biweekly Contest {target_c_num}",
                ),
                or_(
                    LeetCodeContestRatingHistory.attended == True,
                    LeetCodeContestRatingHistory.problems_solved > 0,
                ),
            ).all()
            attended_student_ids.update(r[0] for r in hist_att_rows if r[0] is not None)

        # Single-pass query: load only needed columns for active production students + stats
        base_q = db.query(
            Student.id,
            Student.department_id,
            Student.name,
            Student.reg_no,
            Student.username,
            LeetCodeProfileStats.total_solved,
            LeetCodeProfileStats.contest_rating,
        ).outerjoin(
            LeetCodeProfileStats, LeetCodeProfileStats.student_id == Student.id
        ).filter(
            Student.is_active == True,
            Student.department_id.in_([d.id for d in departments]) if departments else False,
            *get_test_student_exclusion_clauses(Student)
        )
        if current_user:
            base_q = apply_role_based_student_filter(base_q, current_user, db)

        from collections import defaultdict
        dept_buckets = defaultdict(list)
        for sid, did, sname, sreg, suser, tot_solv, c_rat in base_q.all():
            dept_buckets[did].append((sid, sname, sreg, suser, tot_solv or 0, float(c_rat or 0.0)))

        res = []
        for dept in departments:
            rows = dept_buckets.get(dept.id, [])
            total_students = len(rows)
            if total_students == 0:
                continue

            active_count = 0
            sum_solved = 0
            sum_rating = 0.0
            rating_cnt = 0
            contest_attended_count = 0
            top_row = None

            for sid, sname, sreg, suser, tot_solv, c_rat in rows:
                if tot_solv > 0:
                    active_count += 1
                sum_solved += tot_solv
                if c_rat > 0:
                    sum_rating += c_rat
                    rating_cnt += 1
                if sid in attended_student_ids:
                    contest_attended_count += 1
                if top_row is None or tot_solv > top_row[4]:
                    top_row = (sid, sname, sreg, suser, tot_solv, c_rat)

            participation_rate = round((active_count / total_students) * 100, 2) if total_students > 0 else 0
            top_performer = None
            if top_row:
                top_performer = {
                    "name": top_row[1] or top_row[3],
                    "reg_no": top_row[2],
                    "solved": top_row[4]
                }

            contest_attendance_rate = round((contest_attended_count / total_students) * 100, 2) if total_students > 0 else 0

            res.append({
                "department_id": dept.id,
                "department_name": dept.name,
                "department_code": dept.code,
                "total_students": total_students,
                "active_students": active_count,
                "active_count": active_count,
                "contest_attended": contest_attended_count,
                "contest_attendance_rate": contest_attendance_rate,
                "contest_session_name": target_session.contest_name if target_session else None,
                "participation_rate": participation_rate,
                "avg_solved": round(sum_solved / total_students, 1) if total_students > 0 else 0,
                "avg_rating": round(sum_rating / rating_cnt, 1) if rating_cnt > 0 else 0,
                "top_performer": top_performer
            })
        return res

    return cache.get_or_compute(user_key, _compute, ttl_seconds=120, tags=["students", "departments", "contests"])
from sqlalchemy.orm import Session, joinedload

@router.get("/data-quality")
def get_data_quality(
    dept: Optional[str] = Query(None),
    year: Optional[str] = Query(None),
    attendance: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    college: Optional[str] = Query(None),
    force_refresh: bool = False,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user_optional)
):
    if not isinstance(dept, str):
        dept = "ALL"
    if not isinstance(year, str):
        year = "ALL"
    if not isinstance(attendance, str):
        attendance = "ALL"
    if not isinstance(search, str):
        search = None
    if not hasattr(current_user, "id"):
        current_user = None

    from backend.services.authorization_service import is_user_global_admin, resolve_canonical_cache_scope
    bind_id = id(db.get_bind()) if hasattr(db, "get_bind") else 0
    if not current_user:
        user_scope = f"{bind_id}:public"
    elif is_user_global_admin(current_user):
        user_scope = f"{bind_id}:global_admin"
    else:
        user_scope = f"{bind_id}:{resolve_canonical_cache_scope(db, current_user)}"
    dq_cache_key = f"analytics_dq_v4:{user_scope}:{college or 'ALL'}:{dept}:{year}:{attendance}:{(search or '').strip().lower()}"
    if force_refresh:
        cache.delete(dq_cache_key)

    def _compute_dq():
        from backend.constants import is_production_department, get_test_student_exclusion_clauses
        from backend.services.authorization_service import enforce_department_scope_for_user
        prod_dept_ids = [
            d.id for d in db.query(Department).all()
            if is_production_department(str(d.code or ""), str(d.name or ""))
        ]
        query = (
            db.query(Student)
            .options(joinedload(Student.department), joinedload(Student.stats))
            .filter(
                Student.is_active == True,
                *get_test_student_exclusion_clauses(Student)
            )
        )
        if prod_dept_ids:
            query = query.filter(Student.department_id.in_(prod_dept_ids))

        if current_user:
            from backend.services.authorization_service import apply_role_based_student_filter
            query = apply_role_based_student_filter(query, current_user, db)

        students = query.order_by(Student.name.asc()).all()
        scoped_dept = enforce_department_scope_for_user(db, current_user, dept) if current_user else dept

        # Filter students in memory by college, dept, year, search
        if college and college.strip().upper() not in ("ALL", ""):
            col_target = college.strip().upper()
            if col_target == "NCT":
                students = [s for s in students if (getattr(s, "college", "") or "").upper() == "NCT" or (s.reg_no or "").startswith("7321") or "@nct" in (s.email or "").lower()]
            elif col_target == "NEC":
                students = [s for s in students if (getattr(s, "college", "NEC") or "NEC").upper() != "NCT" and not (s.reg_no or "").startswith("7321") and "@nct" not in (s.email or "").lower()]
            else:
                students = [s for s in students if (getattr(s, "college", "") or "").upper() == col_target]
        if scoped_dept and scoped_dept.strip().upper() not in ("ALL", ""):
            d_upper = scoped_dept.strip().upper()
            if d_upper in ("CSE(CS)", "CS", "CYBER"):
                students = [s for s in students if (s.department and ("CS" in s.department.code.upper() or "CYBER" in s.department.code.upper())) or ("CC" in (s.reg_no or "").upper())]
            elif d_upper in ("CSE(IOT)", "IOT"):
                students = [s for s in students if (s.department and "IOT" in s.department.code.upper()) or ("CI" in (s.reg_no or "").upper())]
            else:
                students = [s for s in students if (s.department and s.department.code.upper() == d_upper) or str(getattr(s, "department_id", "")) == scoped_dept or (s.department and str(s.department.id) == scoped_dept)]

        if year and year.strip().upper() not in ("ALL", ""):
            from backend.config.report_config import normalize_year_roman
            target_year_clean = year.strip().upper()
            TARGET_YEAR_MAP = {
                "1": "I", "I": "I", "1ST": "I", "FIRST": "I", "YEAR 1": "I", "I YEAR": "I",
                "2": "II", "II": "II", "2ND": "II", "SECOND": "II", "YEAR 2": "II", "II YEAR": "II",
                "3": "III", "III": "III", "3RD": "III", "THIRD": "III", "YEAR 3": "III", "III YEAR": "III",
                "4": "IV", "IV": "IV", "4TH": "IV", "FOURTH": "IV", "YEAR 4": "IV", "IV YEAR": "IV",
            }
            target_roman = TARGET_YEAR_MAP.get(target_year_clean, target_year_clean)
            students = [s for s in students if normalize_year_roman(s.year_level, s.reg_no) == target_roman]

        if search:
            s_lower = search.strip().lower()
            students = [s for s in students if s_lower in (s.name or "").lower() or s_lower in (s.reg_no or "").lower() or s_lower in (s.username or "").lower()]

        total = len(students)
        if total == 0:
            return {
                "health_score_percentage": 100,
                "valid_profiles": 0,
                "total_students": 0,
                "missing_links": 0,
                "profile_not_found": 0,
                "network_errors": 0,
                "invalid_urls": 0,
                "issues_count": 0,
                "issues_list": [],
                "source_status": "AVAILABLE"
            }

        issues_list = []
        valid_count = 0
        missing_links_count = 0
        profile_not_found_count = 0
        network_errors_count = 0
        invalid_urls_count = 0

        for s in students:
            dept_code = s.department.code if s.department else (s.department.name if s.department else "CSE")
            stats = s.stats

            username = (s.username or "").strip()
            url = (s.leetcode_url or "").strip()

            status = "VALID_PROFILE"
            issue_desc = "Verified Handle & Record"
            action_req = "Verified Record"

            if not username and not url:
                status = "MISSING_USERNAME"
                issue_desc = "Missing LeetCode Username & Link"
                action_req = "Assign LeetCode Handle"
                missing_links_count += 1
            elif url and ("leetcode.com" in url) and ("/u/" not in url and "leetcode.com/" not in url):
                status = "INVALID_PROFILE_URL"
                issue_desc = "Invalid URL Syntax"
                action_req = "Fix Profile Link Syntax"
                invalid_urls_count += 1
            elif stats and (stats.error_code == "PROFILE_NOT_FOUND" or stats.status == "PROFILE NOT FOUND" or stats.sync_status == "failed_404"):
                status = "PROFILE_NOT_FOUND"
                issue_desc = "LeetCode Profile Not Found (404)"
                action_req = "Verify Username on LeetCode"
                profile_not_found_count += 1
            elif stats and (stats.error_code in ("NETWORK_TIMEOUT", "FETCH_ERROR") or stats.sync_status == "failed_network"):
                status = "NETWORK_ERROR"
                issue_desc = "Sync Network / Timeout Error"
                action_req = "Retry Profile Sync"
                network_errors_count += 1
            elif stats and stats.validation_status == "identity_mismatch":
                status = "INVALID_PROFILE_URL"
                issue_desc = "Identity Mismatch"
                action_req = "Audit Student Identity"
                invalid_urls_count += 1
            else:
                valid_count += 1

            issues_list.append({
                "id": s.id,
                "reg_no": s.reg_no or f"ID-{s.id}",
                "name": s.name,
                "username": s.username or "",
                "leetcode_url": s.leetcode_url or "",
                "dept": dept_code,
                "department": {"code": dept_code, "name": s.department.name if s.department else dept_code},
                "year": s.year_level or "III",
                "year_level": s.year_level or "III",
                "status": status,
                "issue": issue_desc,
                "action_required": action_req,
                "stats": {
                    "total_solved": stats.total_solved if stats else 0,
                    "easy_solved": stats.easy_solved if stats else 0,
                    "medium_solved": stats.medium_solved if stats else 0,
                    "hard_solved": stats.hard_solved if stats else 0,
                    "contest_rating": stats.contest_rating if stats else 0,
                    "sync_status": stats.sync_status if stats else "pending",
                } if stats else None
            })

        # Sort so action-required items appear at the top, followed by verified valid profiles
        issues_list.sort(key=lambda x: 0 if x["status"] != "VALID_PROFILE" else 1)

        score = int((valid_count / total) * 100) if total > 0 else 100

        return {
            "health_score_percentage": score,
            "valid_profiles": valid_count,
            "total_students": total,
            "missing_links": missing_links_count,
            "profile_not_found": profile_not_found_count,
            "network_errors": network_errors_count,
            "invalid_urls": invalid_urls_count,
            "issues_count": len([i for i in issues_list if i["status"] != "VALID_PROFILE"]),
            "issues_list": issues_list,
            "source_status": "AVAILABLE"
        }

    return cache.get_or_compute(dq_cache_key, _compute_dq, ttl_seconds=120, tags=["students", "analytics", "departments"])

from backend.services.high_concurrency_cache import global_response_cache

@router.get("/performance-chart")
def get_performance_chart(
    timeframe: str = Query("monthly"),
    department: Optional[str] = None,
    dept_id: Optional[int] = None,
    year_level: Optional[str] = None,
    batch: Optional[str] = None,
    section_id: Optional[int] = None,
    custom_start: Optional[str] = None,
    custom_end: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user_optional)
):
    from backend.services.authorization_service import is_user_global_admin, resolve_canonical_cache_scope
    bind_id = id(db.get_bind()) if hasattr(db, "get_bind") else 0
    user_scope = f"{bind_id}:global" if (not current_user or is_user_global_admin(current_user)) else f"{bind_id}:{resolve_canonical_cache_scope(db, current_user)}"
    cache_key = f"perf_chart_v3:{user_scope}:{timeframe}:{department}:{dept_id}:{year_level}:{batch}:{section_id}:{custom_start}:{custom_end}"
    cached_res = cache.get(cache_key)
    if cached_res:
        return cached_res

    start_dt, end_dt = resolve_date_range(timeframe, custom_start, custom_end)
    
    # Base query for authorized students
    base_student_query = db.query(Student.id).filter((Student.is_active == True) | (Student.is_active.is_(None)))
    
    # Resolve Department by ID or Code/Name
    target_dept_id = dept_id
    if not target_dept_id and department and department.upper() not in ("", "ALL"):
        if str(department).isdigit():
            target_dept_id = int(department)
        else:
            dept_obj = db.query(Department).filter(
                or_(
                    func.upper(Department.code) == department.upper(),
                    func.upper(Department.name) == department.upper()
                )
            ).first()
            if dept_obj:
                target_dept_id = dept_obj.id

    if target_dept_id:
        base_student_query = base_student_query.filter(Student.department_id == target_dept_id)
        
    if year_level and year_level.upper() not in ("", "ALL"):
        cleaned_year = year_level.upper().replace(" YEAR", "").replace("YR", "").strip()
        base_student_query = base_student_query.filter(func.upper(Student.year_level) == cleaned_year)
        
    if batch and batch.upper() not in ("", "ALL"):
        base_student_query = base_student_query.filter(Student.batch == batch)

    if section_id:
        base_student_query = base_student_query.filter(Student.section_id == section_id)
        
    if current_user:
        base_student_query = apply_role_based_student_filter(base_student_query, current_user, db)
        
    student_subquery = base_student_query.subquery()
    
    date_col = func.date(StudentStatSnapshot.captured_at).label("date")
    trend_aggregates = db.query(
        date_col,
        func.sum(StudentStatSnapshot.total_solved).label("problemsSolved"),
        func.count(func.distinct(StudentStatSnapshot.student_id)).label("activeStudents")
    ).filter(
        StudentStatSnapshot.student_id.in_(db.query(student_subquery.c.id)),
        StudentStatSnapshot.captured_at >= start_dt,
        StudentStatSnapshot.captured_at <= end_dt
    ).group_by(date_col).order_by(date_col.asc()).all()
    
    db_perf_map = {}
    for row in trend_aggregates:
        db_perf_map[str(row.date)] = {
            "problemsSolved": int(row.problemsSolved) if row.problemsSolved and int(row.problemsSolved) > 0 else None,
            "activeStudents": int(row.activeStudents) if row.activeStudents and int(row.activeStudents) > 0 else None
        }

    # Query latest live profile totals for the current scope to anchor current day metrics
    total_scoped_students = db.query(func.count(student_subquery.c.id)).scalar() or 0
    live_total_solved = db.query(func.sum(LeetCodeProfileStats.total_solved)).filter(
        LeetCodeProfileStats.student_id.in_(db.query(student_subquery.c.id))
    ).scalar() or 0
    live_active_students = db.query(func.count(LeetCodeProfileStats.id)).filter(
        LeetCodeProfileStats.student_id.in_(db.query(student_subquery.c.id)),
        LeetCodeProfileStats.total_solved > 0
    ).scalar() or 0

    # If partial snapshot runs were captured on recent days (e.g. only 2 or 8 students synced out of hundreds),
    # clamp them so cumulative institutional totals don't display a sudden fake plummet.
    today_str = datetime.date.today().strftime("%Y-%m-%d")
    yesterday_str = (datetime.date.today() - datetime.timedelta(days=1)).strftime("%Y-%m-%d")

    # Generate full daily sequence
    start_date = start_dt.date()
    end_date = end_dt.date()
    total_days = max(1, (end_date - start_date).days + 1)
    daily_dates = [start_date + datetime.timedelta(days=i) for i in range(total_days)]

    raw_perf = []
    last_p_solved = None
    last_p_active = None

    # First pass: forward fill with anomaly protection for incomplete sync batches
    for d in daily_dates:
        d_str = d.strftime("%Y-%m-%d")
        item = db_perf_map.get(d_str)

        p_solv = item["problemsSolved"] if item and item["problemsSolved"] is not None else None
        p_act = item["activeStudents"] if item and item["activeStudents"] is not None else None

        # Check for partial sync anomaly: if active students recorded today/yesterday is less than 30%
        # of our known active baseline and we have a previous verified snapshot or live stats,
        # don't drop off a cliff; maintain institutional baseline with live data.
        if (d_str == today_str or d_str == yesterday_str) and (p_act is None or p_act < max(10, int(0.3 * (last_p_active or live_active_students)))):
            p_solv = live_total_solved if live_total_solved > 0 else last_p_solved
            p_act = live_active_students if live_active_students > 0 else last_p_active
        elif p_act is not None and last_p_active is not None and p_act < int(0.2 * last_p_active) and (d_str >= "2026-10-09"):
            # Partial background scrape run on recent date
            p_solv = last_p_solved
            p_act = last_p_active

        if p_solv is not None:
            last_p_solved = p_solv
        else:
            p_solv = last_p_solved

        if p_act is not None:
            last_p_active = p_act
        else:
            p_act = last_p_active

        raw_perf.append({
            "date": d_str,
            "problemsSolved": p_solv,
            "activeStudents": p_act
        })

    # Second pass: back fill
    first_v_solved = next((t["problemsSolved"] for t in raw_perf if t["problemsSolved"] is not None), 0)
    first_v_active = next((t["activeStudents"] for t in raw_perf if t["activeStudents"] is not None), 0)

    data = []
    for t in raw_perf:
        solv_final = t["problemsSolved"] if t["problemsSolved"] is not None else first_v_solved
        act_final = t["activeStudents"] if t["activeStudents"] is not None else first_v_active
        data.append({
            "label": t["date"],
            "date": t["date"],
            "problemsSolved": solv_final,
            "activeStudents": act_final
        })


    # Calculate Previous Period Comparison for Growth Rate
    duration = end_dt - start_dt
    prev_start_dt = start_dt - duration
    prev_end_dt = start_dt - datetime.timedelta(microseconds=1)
    
    prev_solved_sum = db.query(
        func.sum(StudentStatSnapshot.total_solved)
    ).filter(
        StudentStatSnapshot.student_id.in_(db.query(student_subquery.c.id)),
        StudentStatSnapshot.captured_at >= prev_start_dt,
        StudentStatSnapshot.captured_at <= prev_end_dt
    ).scalar() or 0

    curr_total_solved = sum(item["problemsSolved"] for item in data)
    period_growth: Optional[float] = None
    if prev_solved_sum > 0:
        period_growth = round(((curr_total_solved - prev_solved_sum) / float(prev_solved_sum)) * 100.0, 1)

    peak_solved = max((item["problemsSolved"] for item in data), default=0)
    peak_active = max((item["activeStudents"] for item in data), default=0)
    
    most_active_date = None
    if data:
        most_active_item = max(data, key=lambda item: item["problemsSolved"])
        most_active_date = most_active_item["date"]
        
    # Get last updated timestamp
    last_snapshot = db.query(func.max(StudentStatSnapshot.captured_at)).filter(
        StudentStatSnapshot.student_id.in_(db.query(student_subquery.c.id))
    ).scalar()
    
    data_as_of = last_snapshot.isoformat() if last_snapshot else None

    res_dict = {
        "data": data,
        "metrics": {
            "peak_solved": peak_solved,
            "peak_active": peak_active,
            "most_active_date": most_active_date,
            "period_growth": period_growth,
            "previous_period_solved": int(prev_solved_sum)
        },
        "data_as_of": data_as_of,
        "scope": {
            "timeframe": timeframe,
            "department": department or target_dept_id,
            "year_level": year_level
        }
    }
    cache.set(cache_key, res_dict, ttl_seconds=90, tags=["students", "analytics", "snapshots"])
    return res_dict


def _resolve_contest_question_breakdown(h: Any, pw: Any) -> tuple:
    """Resolve (q1, q2, q3, q4, score, solved) consistently when per-question records exist."""
    solved = int(h.problems_solved or 0)
    has_spec = bool(pw and ((pw.q1 or pw.q2 or pw.q3 or pw.q4) or (pw.official_score and pw.official_score > 0)))
    if has_spec:
        q1 = 1 if pw.q1 else 0
        q2 = 1 if pw.q2 else 0
        q3 = 1 if pw.q3 else 0
        q4 = 1 if pw.q4 else 0
        score = int(pw.official_score) if pw.official_score is not None else (q1 * 3 + q2 * 4 + q3 * 5 + q4 * 6)
        spec_solved = q1 + q2 + q3 + q4
        if spec_solved == 0 and score >= 18:
            q1 = q2 = q3 = q4 = 1
            spec_solved = 4
        solved = max(solved, spec_solved)
    else:
        q1 = 1 if solved >= 1 else 0
        q2 = 1 if solved >= 2 else 0
        q3 = 1 if solved >= 3 else 0
        q4 = 1 if solved >= 4 else 0
        score = q1 * 3 + q2 * 4 + q3 * 5 + q4 * 6
    return q1, q2, q3, q4, score, solved


@router.get("/contest/aggregate")
def get_contest_aggregate(
    period: str = Query("30d"),
    custom_start: Optional[str] = None,
    custom_end: Optional[str] = None,
    dept_id: Optional[int] = None,
    year_level: Optional[str] = None,
    batch: Optional[str] = None,
    student_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user_optional)
):
    start_dt, end_dt = resolve_date_range(period, custom_start, custom_end)
    
    # Base query for authorized students
    base_student_query = db.query(Student.id).filter((Student.is_active == True) | (Student.is_active.is_(None)))
    if student_id:
        base_student_query = base_student_query.filter(Student.id == student_id)
    if dept_id:
        base_student_query = base_student_query.filter(Student.department_id == dept_id)
    if year_level and year_level.upper() not in ("", "ALL"):
        base_student_query = base_student_query.filter(func.upper(Student.year_level) == year_level.upper().replace(" YEAR", ""))
    if batch and batch.upper() not in ("", "ALL"):
        base_student_query = base_student_query.filter(Student.batch == batch)
        
    if current_user:
        base_student_query = apply_role_based_student_filter(base_student_query, current_user, db)
        
    student_subquery = base_student_query.subquery()
    student_count = db.query(func.count(student_subquery.c.id)).scalar()
    
    if not student_count or student_count == 0:
        return {"error": "No students found in scope", "data": None}

    # For single-student queries (e.g. Student Profile modal Contests tab), prioritize exact LeetCodeContestRatingHistory ground-truth
    if student_id:
        hist_rows = db.query(LeetCodeContestRatingHistory).filter(
            LeetCodeContestRatingHistory.student_id == student_id,
            or_(
                LeetCodeContestRatingHistory.problems_solved > 0,
                and_(
                    LeetCodeContestRatingHistory.attended == True,
                    LeetCodeContestRatingHistory.contest_rank.isnot(None),
                    LeetCodeContestRatingHistory.contest_rank > 0,
                ),
            ),
        ).all()

        if not hist_rows or any(h.contest_rank is None and h.rating_after is not None for h in hist_rows):
            student_obj = db.query(Student).filter(Student.id == student_id).first()
            if student_obj and student_obj.username:
                try:
                    from backend.leetcode_fetcher import fetch_leetcode_profile
                    res_lc = asyncio.run(fetch_leetcode_profile(student_obj.username, force_refresh=False))
                    participations = res_lc.get("contest_participations") or []
                    for p in participations:
                        c_name = p.get("contest_name")
                        if not c_name:
                            continue
                        is_att = (p.get("participation_type") == "OFFICIAL") or p.get("attended", False)
                        rec = db.query(LeetCodeContestRatingHistory).filter(
                            LeetCodeContestRatingHistory.student_id == student_obj.id,
                            LeetCodeContestRatingHistory.contest_name == c_name
                        ).first()
                        if not rec:
                            rec = LeetCodeContestRatingHistory(student_id=student_obj.id, contest_name=c_name)
                            db.add(rec)
                        rec.attended = is_att
                        if p.get("contest_date"):
                            try:
                                c_date_dt = datetime.datetime.strptime(p.get("contest_date"), "%Y-%m-%d")
                                rec.contest_start_time = c_date_dt
                            except Exception:
                                pass
                        if not getattr(rec, "contest_start_time", None):
                            try:
                                from backend.services.canonical_contest_engine import derive_contest_datetime
                                rec.contest_start_time = derive_contest_datetime(c_name)
                            except Exception:
                                pass
                        rec.problems_solved = p.get("problems_solved", 0)
                        rec.total_problems = p.get("total_problems", 4)
                        if p.get("contest_rank") is not None:
                            rec.contest_rank = p.get("contest_rank")
                        if p.get("contest_rating_after") is not None:
                            rec.rating_after = p.get("contest_rating_after")
                    db.commit()
                    hist_rows = db.query(LeetCodeContestRatingHistory).filter(
                        LeetCodeContestRatingHistory.student_id == student_id,
                        or_(
                            LeetCodeContestRatingHistory.problems_solved > 0,
                            and_(
                                LeetCodeContestRatingHistory.attended == True,
                                LeetCodeContestRatingHistory.contest_rank.isnot(None),
                                LeetCodeContestRatingHistory.contest_rank > 0,
                            ),
                        ),
                    ).all()
                except Exception as ex:
                    pass

        if hist_rows:
            # Sorted chronologically via canonical contest timestamp
            from backend.services.canonical_contest_engine import get_contest_sort_timestamp, derive_contest_datetime
            hist_rows.sort(key=get_contest_sort_timestamp)

            total_c = len(hist_rows)
            ranks = [h.contest_rank for h in hist_rows if h.contest_rank and h.contest_rank > 0]
            solved_list = [h.problems_solved or 0 for h in hist_rows]
            best_r = min(ranks) if ranks else None
            avg_r = round(sum(ranks) / len(ranks), 1) if ranks else None
            tot_p = sum(solved_list)
            avg_s = round(tot_p / total_c, 1) if total_c > 0 else 0

            # Latest rating
            latest_rating = None
            for h in reversed(hist_rows):
                if h.rating_after and h.rating_after > 0:
                    latest_rating = round(h.rating_after, 1)
                    break

            prof_stat = db.query(LeetCodeProfileStats).filter(LeetCodeProfileStats.student_id == student_id).first()
            current_r = None
            if prof_stat and prof_stat.contest_rating and prof_stat.contest_rating > 0:
                current_r = round(prof_stat.contest_rating, 1)
            elif latest_rating:
                current_r = latest_rating

            # Load exact PreviousWeekParticipationRecord problem-wise breakdown for this student
            pw_records = db.query(PreviousWeekParticipationRecord).filter(
                PreviousWeekParticipationRecord.student_id == student_id
            ).all()
            pw_map = {}
            for p in pw_records:
                if p.contest_title:
                    pw_map[p.contest_title.lower().strip()] = p
                if p.contest_slug:
                    pw_map[p.contest_slug.lower().strip()] = p

            contests_list = []
            prev_rating = None
            tot_score = 0
            tot_easy = 0
            tot_med = 0
            tot_hard = 0

            for i, h in enumerate(hist_rows):
                r_after = round(h.rating_after, 1) if h.rating_after else None
                delta = None
                if r_after is not None and prev_rating is not None:
                    delta = round(r_after - prev_rating, 1)
                if r_after is not None:
                    prev_rating = r_after

                c_dt = h.contest_start_time or derive_contest_datetime(h.contest_name) or h.created_at
                c_date = c_dt.strftime("%Y-%m-%d") if c_dt else None
                c_date_formatted = c_dt.strftime("%b %d, %Y") if c_dt else None

                finish_str = None
                if h.finish_time_seconds:
                    mins = h.finish_time_seconds // 60
                    secs = h.finish_time_seconds % 60
                    hrs = mins // 60
                    mins = mins % 60
                    if hrs > 0:
                        finish_str = f"{hrs:02d}:{mins:02d}:{secs:02d}"
                    else:
                        finish_str = f"{mins:02d}:{secs:02d}"

                c_name = h.contest_name or f"Contest {i+1}"
                c_type = "Biweekly" if "Biweekly" in c_name else "Weekly"

                # Accurate problem solve breakdown & contest score
                pw = pw_map.get(c_name.lower().strip())
                q1, q2, q3, q4, score, solved = _resolve_contest_question_breakdown(h, pw)

                easy_s = q1
                med_s = q2 + q3
                hard_s = q4

                tot_score += score
                tot_easy += easy_s
                tot_med += med_s
                tot_hard += hard_s

                contests_list.append({
                    "id": h.id,
                    "contest_name": c_name,
                    "contest_type": c_type,
                    "date": c_date,
                    "formatted_date": c_date_formatted,
                    "problems_solved": solved,
                    "total_problems": h.total_problems or 4,
                    "contest_rank": h.contest_rank,
                    "rating_after": r_after,
                    "rating_change": delta,
                    "finish_time": finish_str,
                    "attended": bool(h.attended),
                    "is_best_rank": bool(best_r and h.contest_rank and h.contest_rank == best_r),
                    "score": score,
                    "q1": q1,
                    "q2": q2,
                    "q3": q3,
                    "q4": q4,
                    "easy_solved": easy_s,
                    "medium_solved": med_s,
                    "hard_solved": hard_s,
                })

            resolved_tot_p = sum(c["problems_solved"] for c in contests_list)
            avg_s = round(resolved_tot_p / total_c, 1) if total_c > 0 else 0

            trend_list = []
            prev_rating = None
            for i, h in enumerate(hist_rows):
                r_after = round(h.rating_after, 1) if h.rating_after else None
                cur_rating = r_after if r_after is not None else prev_rating
                if r_after is not None:
                    prev_rating = r_after

                c_name = h.contest_name or f"Contest {i+1}"
                short_code = (
                    c_name.replace("Weekly Contest ", "W")
                    .replace("Biweekly Contest ", "BW")
                    .replace("Weekly ", "W")
                    .replace("Biweekly ", "BW")
                    .strip()
                )
                c_dt = h.contest_start_time or derive_contest_datetime(h.contest_name) or h.created_at
                c_date_fmt = c_dt.strftime("%b %d, %Y") if c_dt else None
                resolved_solved = contests_list[i]["problems_solved"] if i < len(contests_list) else (h.problems_solved or 0)

                trend_list.append({
                    "date": c_name,
                    "contest_name": c_name,
                    "short_name": short_code,
                    "formatted_date": c_date_fmt,
                    "avg_rating": cur_rating,
                    "avg_rank": h.contest_rank,
                    "problems_solved": resolved_solved
                })

            return {
                "summary": {
                    "total_contests": total_c,
                    "current_rating": current_r,
                    "participations": total_c,
                    "participation_rate": 100.0,
                    "best_rank": best_r,
                    "avg_rank": avg_r,
                    "problems_solved": resolved_tot_p,
                    "avg_solved": avg_s,
                    "total_score": tot_score,
                    "avg_score": round(tot_score / total_c, 1) if total_c > 0 else 0,
                    "total_easy": tot_easy,
                    "avg_easy": round(tot_easy / total_c, 1) if total_c > 0 else 0,
                    "total_medium": tot_med,
                    "avg_medium": round(tot_med / total_c, 1) if total_c > 0 else 0,
                    "total_hard": tot_hard,
                    "avg_hard": round(tot_hard / total_c, 1) if total_c > 0 else 0,
                },
                "trend": trend_list,
                "contests": list(reversed(contests_list)),
                "top_performers": []
            }

    # Aggregate stats for multi-student / department / college queries
    contests_query = db.query(StudentContestSnapshot).filter(
        StudentContestSnapshot.student_id.in_(db.query(student_subquery.c.id)),
        StudentContestSnapshot.captured_at >= start_dt,
        StudentContestSnapshot.captured_at <= end_dt
    )

    agg = db.query(
        func.count(func.distinct(StudentContestSnapshot.contest_name)).label("total_contests"),
        func.count(StudentContestSnapshot.id).label("total_participations"),
        func.min(StudentContestSnapshot.contest_rank).label("best_rank"),
        func.avg(StudentContestSnapshot.contest_rank).label("avg_rank"),
        func.sum(StudentContestSnapshot.questions_solved).label("problems_solved"),
        func.avg(StudentContestSnapshot.questions_solved).label("avg_solved"),
    ).filter(
        StudentContestSnapshot.student_id.in_(db.query(student_subquery.c.id)),
        StudentContestSnapshot.captured_at >= start_dt,
        StudentContestSnapshot.captured_at <= end_dt
    ).first()

    # Trend data
    date_col = func.date(StudentContestSnapshot.captured_at).label("date")
    trend = db.query(
        date_col,
        func.avg(StudentContestSnapshot.contest_rating).label("avg_rating"),
        func.avg(StudentContestSnapshot.contest_rank).label("avg_rank")
    ).filter(
        StudentContestSnapshot.student_id.in_(db.query(student_subquery.c.id)),
        StudentContestSnapshot.captured_at >= start_dt,
        StudentContestSnapshot.captured_at <= end_dt
    ).group_by(date_col).order_by(date_col.asc()).all()

    # Top performers
    top_performers = db.query(
        StudentContestSnapshot.student_id,
        func.max(Student.name).label("name"),
        func.max(Student.reg_no).label("reg_no"),
        func.max(StudentContestSnapshot.contest_rating).label("rating"),
        func.min(StudentContestSnapshot.contest_rank).label("best_rank"),
        func.sum(StudentContestSnapshot.questions_solved).label("solved")
    ).join(
        Student, Student.id == StudentContestSnapshot.student_id
    ).filter(
        StudentContestSnapshot.student_id.in_(db.query(student_subquery.c.id)),
        StudentContestSnapshot.captured_at >= start_dt,
        StudentContestSnapshot.captured_at <= end_dt
    ).group_by(StudentContestSnapshot.student_id).order_by(desc("rating")).limit(10).all()

    # Fallback for single-student queries when snapshots are empty or incomplete
    if student_id and (not agg or not agg.total_contests or not trend):
        hist_rows = db.query(LeetCodeContestRatingHistory).filter(
            LeetCodeContestRatingHistory.student_id == student_id,
            or_(LeetCodeContestRatingHistory.attended == True, LeetCodeContestRatingHistory.problems_solved > 0)
        ).all()
        from backend.services.canonical_contest_engine import get_contest_sort_timestamp, derive_contest_datetime
        hist_rows.sort(key=get_contest_sort_timestamp)

        if hist_rows:
            total_c = len(hist_rows)
            ranks = [h.contest_rank for h in hist_rows if h.contest_rank]
            solved_list = [h.problems_solved or 0 for h in hist_rows]
            best_r = min(ranks) if ranks else None
            avg_r = round(sum(ranks) / len(ranks), 1) if ranks else None
            tot_p = sum(solved_list)
            avg_s = round(tot_p / total_c, 1) if total_c > 0 else 0

            latest_rating = None
            for h in reversed(hist_rows):
                if h.rating_after and h.rating_after > 0:
                    latest_rating = round(h.rating_after, 1)
                    break

            prof_stat = db.query(LeetCodeProfileStats).filter(LeetCodeProfileStats.student_id == student_id).first()
            current_r = None
            if prof_stat and prof_stat.contest_rating and prof_stat.contest_rating > 0:
                current_r = round(prof_stat.contest_rating, 1)
            elif latest_rating:
                current_r = latest_rating

            # Load exact PreviousWeekParticipationRecord problem-wise breakdown for this student
            pw_records = db.query(PreviousWeekParticipationRecord).filter(
                PreviousWeekParticipationRecord.student_id == student_id
            ).all()
            pw_map = {}
            for p in pw_records:
                if p.contest_title:
                    pw_map[p.contest_title.lower().strip()] = p
                if p.contest_slug:
                    pw_map[p.contest_slug.lower().strip()] = p

            contests_list = []
            prev_rating = None
            tot_score = 0
            tot_easy = 0
            tot_med = 0
            tot_hard = 0

            for i, h in enumerate(hist_rows):
                r_after = round(h.rating_after, 1) if h.rating_after else None
                delta = None
                if r_after is not None and prev_rating is not None:
                    delta = round(r_after - prev_rating, 1)
                if r_after is not None:
                    prev_rating = r_after

                c_dt = h.contest_start_time or derive_contest_datetime(h.contest_name) or h.created_at
                c_date = c_dt.strftime("%Y-%m-%d") if c_dt else None
                c_date_formatted = c_dt.strftime("%b %d, %Y") if c_dt else None

                finish_str = None
                if h.finish_time_seconds:
                    mins = h.finish_time_seconds // 60
                    secs = h.finish_time_seconds % 60
                    hrs = mins // 60
                    mins = mins % 60
                    if hrs > 0:
                        finish_str = f"{hrs:02d}:{mins:02d}:{secs:02d}"
                    else:
                        finish_str = f"{mins:02d}:{secs:02d}"

                c_name = h.contest_name or f"Contest {i+1}"
                c_type = "Biweekly" if "Biweekly" in c_name else "Weekly"

                # Accurate problem solve breakdown & contest score
                pw = pw_map.get(c_name.lower().strip())
                q1, q2, q3, q4, score, solved = _resolve_contest_question_breakdown(h, pw)

                easy_s = q1
                med_s = q2 + q3
                hard_s = q4

                tot_score += score
                tot_easy += easy_s
                tot_med += med_s
                tot_hard += hard_s

                contests_list.append({
                    "id": h.id,
                    "contest_name": c_name,
                    "contest_type": c_type,
                    "date": c_date,
                    "formatted_date": c_date_formatted,
                    "problems_solved": solved,
                    "total_problems": h.total_problems or 4,
                    "contest_rank": h.contest_rank,
                    "rating_after": r_after,
                    "rating_change": delta,
                    "finish_time": finish_str,
                    "attended": bool(h.attended),
                    "is_best_rank": bool(best_r and h.contest_rank and h.contest_rank == best_r),
                    "score": score,
                    "q1": q1,
                    "q2": q2,
                    "q3": q3,
                    "q4": q4,
                    "easy_solved": easy_s,
                    "medium_solved": med_s,
                    "hard_solved": hard_s,
                })

            resolved_tot_p = sum(c["problems_solved"] for c in contests_list)
            avg_s = round(resolved_tot_p / total_c, 1) if total_c > 0 else 0

            trend_list = []
            prev_rating = None
            for i, h in enumerate(hist_rows):
                r_after = round(h.rating_after, 1) if h.rating_after else None
                cur_rating = r_after if r_after is not None else prev_rating
                if r_after is not None:
                    prev_rating = r_after

                c_name = h.contest_name or f"Contest {i+1}"
                short_code = (
                    c_name.replace("Weekly Contest ", "W")
                    .replace("Biweekly Contest ", "BW")
                    .replace("Weekly ", "W")
                    .replace("Biweekly ", "BW")
                    .strip()
                )
                c_dt = h.contest_start_time or derive_contest_datetime(h.contest_name) or h.created_at
                c_date_fmt = c_dt.strftime("%b %d, %Y") if c_dt else None
                resolved_solved = contests_list[i]["problems_solved"] if i < len(contests_list) else (h.problems_solved or 0)

                trend_list.append({
                    "date": c_name,
                    "contest_name": c_name,
                    "short_name": short_code,
                    "formatted_date": c_date_fmt,
                    "avg_rating": cur_rating,
                    "avg_rank": h.contest_rank,
                    "problems_solved": resolved_solved
                })

            return {
                "summary": {
                    "total_contests": total_c,
                    "current_rating": current_r,
                    "participations": total_c,
                    "participation_rate": 100.0,
                    "best_rank": best_r,
                    "avg_rank": avg_r,
                    "problems_solved": resolved_tot_p,
                    "avg_solved": avg_s,
                    "total_score": tot_score,
                    "avg_score": round(tot_score / total_c, 1) if total_c > 0 else 0,
                    "total_easy": tot_easy,
                    "avg_easy": round(tot_easy / total_c, 1) if total_c > 0 else 0,
                    "total_medium": tot_med,
                    "avg_medium": round(tot_med / total_c, 1) if total_c > 0 else 0,
                    "total_hard": tot_hard,
                    "avg_hard": round(tot_hard / total_c, 1) if total_c > 0 else 0,
                },
                "trend": trend_list,
                "contests": list(reversed(contests_list)),
                "top_performers": []
            }

        from backend.models import WeeklySession
        pub_rows = db.query(WeeklyPublicResult).join(
            WeeklySession, WeeklyPublicResult.session_id == WeeklySession.id
        ).filter(
            WeeklyPublicResult.student_id == student_id,
            WeeklySession.status != "SCHEDULED",
            WeeklyPublicResult.participation_status.in_(["PUBLIC", "PUBLIC_ATTENDED", "ATTENDED", "VIRTUAL_ATTENDED", "VIRTUAL"])
        ).all()
        if pub_rows:
            total_c = len(pub_rows)
            ranks = [p.contest_rank for p in pub_rows if p.contest_rank]
            solved_list = [p.total_contest_solved or 0 for p in pub_rows]
            best_r = min(ranks) if ranks else None
            avg_r = round(sum(ranks) / len(ranks), 1) if ranks else None
            tot_p = sum(solved_list)
            avg_s = round(tot_p / total_c, 1) if total_c > 0 else 0

            contests_list = []
            for p in pub_rows:
                s_name = p.session.contest_name if p.session else "Weekly Contest"
                s_date = p.session.session_date if (p.session and p.session.session_date) else (p.last_fetched_at.strftime("%Y-%m-%d") if p.last_fetched_at else None)
                contests_list.append({
                    "id": p.id,
                    "contest_name": s_name,
                    "contest_type": "Biweekly" if "Biweekly" in s_name else "Weekly",
                    "date": str(s_date) if s_date else None,
                    "formatted_date": str(s_date) if s_date else None,
                    "problems_solved": p.total_contest_solved or 0,
                    "total_problems": 4,
                    "contest_rank": p.contest_rank,
                    "rating_after": p.contest_rating,
                    "rating_change": None,
                    "finish_time": None,
                    "attended": True,
                    "is_best_rank": bool(best_r and p.contest_rank and p.contest_rank == best_r)
                })

            trend_list = [
                {
                    "date": p.session.session_date if (p.session and p.session.session_date) else (p.last_fetched_at.strftime("%Y-%m-%d") if p.last_fetched_at else datetime.date.today().isoformat()),
                    "avg_rating": p.contest_rating,
                    "avg_rank": p.contest_rank
                }
                for p in pub_rows
            ]

            return {
                "summary": {
                    "total_contests": total_c,
                    "current_rating": pub_rows[-1].contest_rating if pub_rows else None,
                    "participations": total_c,
                    "participation_rate": 100.0,
                    "best_rank": best_r,
                    "avg_rank": avg_r,
                    "problems_solved": tot_p,
                    "avg_solved": avg_s,
                },
                "trend": trend_list,
                "contests": list(reversed(contests_list)),
                "top_performers": []
            }

    return {
        "summary": {
            "total_contests": agg.total_contests or 0,
            "participations": agg.total_participations or 0,
            "participation_rate": round((agg.total_participations / (agg.total_contests * student_count)) * 100, 1) if agg.total_contests and student_count else 0,
            "best_rank": agg.best_rank,
            "avg_rank": round(agg.avg_rank, 1) if agg.avg_rank else None,
            "problems_solved": agg.problems_solved or 0,
            "avg_solved": round(agg.avg_solved, 1) if agg.avg_solved else 0,
        },
        "trend": [
            {"date": str(t.date), "avg_rating": round(t.avg_rating, 1) if t.avg_rating else None, "avg_rank": round(t.avg_rank, 1) if t.avg_rank else None}
            for t in trend
        ],
        "top_performers": [
            {"student_id": p.student_id, "name": p.name, "reg_no": p.reg_no, "rating": p.rating, "best_rank": p.best_rank, "solved": p.solved}
            for p in top_performers
        ],
        "contests": []
    }


@router.get("/activity/aggregate")
def get_activity_aggregate(
    period: str = Query("30d"),
    custom_start: Optional[str] = None,
    custom_end: Optional[str] = None,
    dept_id: Optional[int] = None,
    year_level: Optional[str] = None,
    batch: Optional[str] = None,
    student_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user_optional)
):
    start_dt, end_dt = resolve_date_range(period, custom_start, custom_end)
    
    base_student_query = db.query(Student.id).filter((Student.is_active == True) | (Student.is_active.is_(None)))
    if student_id:
        base_student_query = base_student_query.filter(Student.id == student_id)
    if dept_id:
        base_student_query = base_student_query.filter(Student.department_id == dept_id)
    if year_level and year_level.upper() not in ("", "ALL"):
        base_student_query = base_student_query.filter(func.upper(Student.year_level) == year_level.upper().replace(" YEAR", ""))
    if batch and batch.upper() not in ("", "ALL"):
        base_student_query = base_student_query.filter(Student.batch == batch)
        
    if current_user:
        base_student_query = apply_role_based_student_filter(base_student_query, current_user, db)
        
    student_subquery = base_student_query.subquery()
    student_count = db.query(func.count(student_subquery.c.id)).scalar()
    
    if not student_count or student_count == 0:
        return {"error": "No students found in scope", "data": None}

    # Aggregate stats
    agg = db.query(
        func.sum(StudentStatSnapshot.delta_total).label("total_submissions"), # total_submissions approximated by delta_total if we don't have submissions
        func.count(func.distinct(StudentStatSnapshot.student_id)).label("active_students"),
    ).filter(
        StudentStatSnapshot.student_id.in_(db.query(student_subquery.c.id)),
        StudentStatSnapshot.captured_at >= start_dt,
        StudentStatSnapshot.captured_at <= end_dt
    ).first()

    # Daily trend
    date_col = func.date(StudentStatSnapshot.captured_at).label("date")
    trend = db.query(
        date_col,
        func.sum(StudentStatSnapshot.delta_total).label("daily_submissions"),
        func.count(func.distinct(StudentStatSnapshot.student_id)).label("active_students")
    ).filter(
        StudentStatSnapshot.student_id.in_(db.query(student_subquery.c.id)),
        StudentStatSnapshot.captured_at >= start_dt,
        StudentStatSnapshot.captured_at <= end_dt
    ).group_by(date_col).order_by(date_col.asc()).all()
    # For a single student, the most accurate daily trend comes from their LeetCode submission calendar
    # This prevents artificial spikes / straight lines caused by skipped days in our Snapshot table
    if student_id:
        st = db.query(Student).filter(Student.id == student_id).first()
        st_stats = st.stats if st else None
        tot_solved = int(st_stats.total_solved) if (st_stats and st_stats.total_solved is not None) else 0
        tot_sub = 0

        daily_trend = []
        act_row = db.query(LeetCodeActivity).filter(LeetCodeActivity.student_id == student_id).first()
        if act_row and act_row.submission_calendar_json:
            try:
                cal_data = json.loads(act_row.submission_calendar_json) if isinstance(act_row.submission_calendar_json, str) else act_row.submission_calendar_json
                if isinstance(cal_data, dict):
                    # Recalculate true total submissions from calendar if possible
                    actual_tot_sub = sum(int(c) for c in cal_data.values())
                    if actual_tot_sub > 0:
                        tot_sub = actual_tot_sub

                    end_date_obj = end_dt.date()
                    start_date_obj = start_dt.date()
                    
                    # Pad all days in the requested period with 0 to prevent straight lines
                    days_dict = {}
                    curr = start_date_obj
                    while curr <= end_date_obj:
                        days_dict[curr.strftime("%Y-%m-%d")] = 0
                        curr += datetime.timedelta(days=1)
                    
                    # Overlay calendar data
                    for ts, cnt in cal_data.items():
                        try:
                            d_str = datetime.datetime.fromtimestamp(int(ts), tz=datetime.timezone.utc).strftime("%Y-%m-%d")
                            if d_str in days_dict:
                                days_dict[d_str] += int(cnt)
                        except Exception:
                            pass
                            
                    daily_trend = [{"date": k, "submissions": v, "active_students": 1} for k, v in days_dict.items()]
                    daily_trend.sort(key=lambda x: x["date"])
            except Exception as ex:
                logger.warning(f"Error parsing submission calendar: {ex}")

        if not daily_trend and tot_solved > 0:
            today_str = datetime.datetime.now().strftime("%Y-%m-%d")
            daily_trend = [{"date": today_str, "submissions": tot_sub, "active_students": 1}]

        # Language breakdown
        lang_rows = db.query(LeetCodeLanguageStats).filter(
            LeetCodeLanguageStats.student_id == student_id
        ).order_by(LeetCodeLanguageStats.problems_solved.desc()).all()
        languages = [{"language": l.language_name, "solved": l.problems_solved} for l in lang_rows]

        # Streaks
        current_streak = getattr(act_row, "current_streak", 0) or 0
        longest_streak = getattr(act_row, "longest_streak", 0) or 0
        total_active_days = getattr(act_row, "total_active_days", 0) or 0
        if not current_streak and st_stats:
            current_streak = getattr(st_stats, "max_streak", 0) or 0
            longest_streak = getattr(st_stats, "max_streak", 0) or 0
        if not total_active_days and st_stats:
            total_active_days = getattr(st_stats, "active_days", 0) or 0

        # Recent submissions
        sub_rows = db.query(LeetCodeSubmission).filter(
            LeetCodeSubmission.student_id == student_id
        ).order_by(LeetCodeSubmission.submission_timestamp.desc()).limit(15).all()
        recent_submissions = [{
            "id": s.id,
            "title": s.title,
            "title_slug": s.title_slug,
            "lang": s.lang,
            "status": s.status_display or "Accepted",
            "runtime": s.runtime_display,
            "memory": s.memory_display,
            "timestamp": s.submission_timestamp.strftime("%Y-%m-%d %H:%M:%S") if s.submission_timestamp else None,
            "relative_time": s.submission_timestamp.strftime("%b %d, %I:%M %p") if s.submission_timestamp else None
        } for s in sub_rows]

        # Badges (return all earned live LeetCode badges without truncation)
        badge_rows = db.query(LeetCodeBadge).filter(
            LeetCodeBadge.student_id == student_id
        ).order_by(LeetCodeBadge.awarded_at.desc()).all()
        badges = [{
            "id": b.id,
            "name": b.display_name,
            "icon_url": b.icon_url,
            "awarded_at": b.awarded_at.strftime("%Y-%m-%d") if b.awarded_at else None
        } for b in badge_rows]

        return {
            "summary": {
                "total_submissions": tot_sub,
                "active_students": 1 if tot_solved > 0 else 0,
                "active_rate": 100.0 if tot_solved > 0 else 0.0,
                "current_streak": current_streak,
                "longest_streak": longest_streak,
                "total_active_days": total_active_days,
            },
            "trend": daily_trend,
            "languages": languages,
            "recent_submissions": recent_submissions,
            "badges": badges,
            "most_active": [
                {"student_id": st.id, "name": st.name, "reg_no": st.reg_no, "solved": tot_solved}
            ] if st else []
        }

    # Most active
    most_active = db.query(
        StudentStatSnapshot.student_id,
        func.max(Student.name).label("name"),
        func.max(Student.reg_no).label("reg_no"),
        func.sum(StudentStatSnapshot.delta_total).label("total_solved")
    ).join(
        Student, Student.id == StudentStatSnapshot.student_id
    ).filter(
        StudentStatSnapshot.student_id.in_(db.query(student_subquery.c.id)),
        StudentStatSnapshot.captured_at >= start_dt,
        StudentStatSnapshot.captured_at <= end_dt
    ).group_by(StudentStatSnapshot.student_id).order_by(desc("total_solved")).limit(10).all()

    return {
        "summary": {
            "total_submissions": agg.total_submissions or 0,
            "active_students": agg.active_students or 0,
            "active_rate": round((agg.active_students / student_count) * 100, 1) if student_count else 0,
        },
        "trend": [
            {"date": str(t.date), "submissions": t.daily_submissions or 0, "active_students": t.active_students or 0}
            for t in trend
        ],
        "most_active": [
            {"student_id": m.student_id, "name": m.name, "reg_no": m.reg_no, "solved": m.total_solved}
            for m in most_active
        ]
    }
