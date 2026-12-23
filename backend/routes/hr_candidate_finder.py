import os
import io
import datetime
import json
from backend.time_utils import now_ist
from typing import List, Optional, Dict, Any
from fastapi import APIRouter, Depends, Query, HTTPException, Request, Response
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy.orm import Session, joinedload
from pydantic import BaseModel

from backend.database import get_db
from backend.models import (
    Student, Department, LeetCodeProfileStats,
    LeetCodeLanguageStats, LeetCodeContest, LeetCodeProblemStats, User,
    LeetCodeProfile, LeetCodeContestRatingHistory, LeetCodeBadge,
    LeetCodeTopicStats, LeetCodeActivity, LeetCodeSubmission, StudentStatSnapshot,
    WeeklyStudentProgress
)
from backend.services.authorization_service import apply_role_based_student_filter
from backend.leetcode_fetcher import extract_leetcode_username
from backend.security import get_current_user_optional
from backend.constants import resolve_authentic_contest_rating, get_test_student_exclusion_clauses
from backend.exporters.student_pdf_exporter import derive_student_batch_and_year
from backend.exporters.nec_master_excel_design import apply_master_college_identity
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter
from openpyxl.chart import BarChart, PieChart, DoughnutChart, LineChart, Reference

router = APIRouter(prefix="/api/hr-candidate-finder", tags=["HR Candidate Finder"])

def normalize_language_name(lang_name: Optional[str]) -> str:
    if not lang_name:
        return "Unknown"
    cleaned = lang_name.strip().lower()
    if cleaned in ("python", "python3", "py", "python2"):
        return "Python"
    if cleaned in ("java",):
        return "Java"
    if cleaned in ("cpp", "c++", "cplusplus", "g++"):
        return "C++"
    if cleaned in ("c", "gcc"):
        return "C"
    if cleaned in ("mysql", "sql", "mssql", "postgresql", "oraclesql", "database", "sqlite", "plsql"):
        return "MySQL"
    if cleaned in ("javascript", "js"):
        return "JavaScript"
    if cleaned in ("typescript", "ts"):
        return "TypeScript"
    if cleaned in ("c#", "csharp", "cs"):
        return "C#"
    if cleaned in ("golang", "go"):
        return "Go"
    if cleaned in ("kotlin", "kt"):
        return "Kotlin"
    if cleaned in ("rust", "rs"):
        return "Rust"
    if cleaned in ("ruby", "rb"):
        return "Ruby"
    if cleaned in ("swift",):
        return "Swift"
    if cleaned in ("php",):
        return "PHP"
    if cleaned in ("scala",):
        return "Scala"
    if cleaned in ("bash", "shell", "sh"):
        return "Bash"
    return lang_name.strip().title()

def extract_section_name(student_obj: Any) -> Optional[str]:
    if not student_obj:
        return None
    sec = getattr(student_obj, "section", None)
    if not sec:
        return None
    if hasattr(sec, "name") and sec.name:
        s_name = str(sec.name).strip()
        return None if s_name.upper() in ("NEC", "NCT", "N/A", "NA", "NONE", "NULL", "-", "—") else s_name
    if isinstance(sec, dict) and sec.get("name"):
        s_name = str(sec.get("name")).strip()
        return None if s_name.upper() in ("NEC", "NCT", "N/A", "NA", "NONE", "NULL", "-", "—") else s_name
    if isinstance(sec, str) and sec:
        s_name = sec.strip()
        return None if s_name.upper() in ("NEC", "NCT", "N/A", "NA", "NONE", "NULL", "-", "—") else s_name
    return None

def normalize_icon_url(url: Optional[str]) -> str:
    if not url:
        return ""
    cleaned = url.strip()
    if cleaned.startswith("/"):
        return f"https://leetcode.com{cleaned}"
    return cleaned

def resolve_student_leetcode_url(student: Any) -> str:
    if not student:
        return ""
    url = getattr(student, "leetcode_url", None)
    if url and str(url).strip():
        cleaned = str(url).strip()
        if cleaned.startswith("http://") or cleaned.startswith("https://"):
            return cleaned
        return f"https://leetcode.com/u/{cleaned.lstrip('@')}/"
    uname = getattr(student, "username", None) or getattr(student, "primary_leetcode_id", None)
    if uname and str(uname).strip():
        cleaned_uname = str(uname).strip().lstrip('@')
        return f"https://leetcode.com/u/{cleaned_uname}/"
    return ""

def resolve_language_stats_for_student(db: Session, student_id: int) -> tuple[str, List[Dict[str, Any]], Dict[str, int]]:
    """
    Retrieves real Language statistics from LeetCodeLanguageStats or LeetCodeSubmission table.
    Normalizes language names before aggregation to eliminate duplicates like (Python 38, Python 7).
    Returns: (primary_language, language_stats_list, language_breakdown_dict)
    """
    stats = (
        db.query(LeetCodeLanguageStats)
        .filter(LeetCodeLanguageStats.student_id == student_id)
        .all()
    )

    aggregated: Dict[str, int] = {}
    if stats:
        for s in stats:
            if s.problems_solved and s.problems_solved > 0:
                norm_name = normalize_language_name(s.language_name)  # type: ignore
                aggregated[norm_name] = aggregated.get(norm_name, 0) + s.problems_solved  # type: ignore

    if not aggregated:
        # Fallback 1: Query LeetCodeSubmission table for accepted submissions of this student
        sub_records = (
            db.query(LeetCodeSubmission)
            .filter(
                LeetCodeSubmission.student_id == student_id,
                LeetCodeSubmission.status_display == "Accepted"
            )
            .all()
        )
        if not sub_records:
            sub_records = (
                db.query(LeetCodeSubmission)
                .filter(LeetCodeSubmission.student_id == student_id)
                .all()
            )
        if sub_records:
            for s in sub_records:
                if s.lang:
                    norm_name = normalize_language_name(s.lang)  # type: ignore
                    aggregated[norm_name] = aggregated.get(norm_name, 0) + 1

    if aggregated:
        sorted_langs = sorted(aggregated.items(), key=lambda item: item[1], reverse=True)
        lang_list = [
            {
                "language": lang,
                "solved": count,
                "submissions": count,
                "accepted": count
            }
            for lang, count in sorted_langs
        ]
        breakdown = dict(sorted_langs)
        primary = sorted_langs[0][0]
        return (primary, lang_list, breakdown)

    # Never fabricate a default language when LeetCode stats/submissions have not reported one
    return ("—", [], {})


def compute_canonical_scoring(
    total_solved: int,
    easy_solved: int,
    medium_solved: int,
    hard_solved: int,
    contest_rating: float,
    current_streak: int,
    acceptance_rate: Optional[float]
):
    """
    Canonical scoring formula:
    - 40% Total Solved (normalized vs 500)
    - 20% Medium Solved (normalized vs 200)
    - 15% Hard Solved (normalized vs 50)
    - 15% Contest Rating (normalized vs 1800 from 1000)
    - 10% Current Streak (normalized vs 30)
    """
    tot = max(0, total_solved)
    med = max(0, medium_solved)
    hrd = max(0, hard_solved)
    rat = max(0.0, contest_rating)
    strk = max(0, current_streak)

    score_total = min(100.0, (tot / 500.0) * 100.0)
    score_medium = min(100.0, (med / 200.0) * 100.0)
    score_hard = min(100.0, (hrd / 50.0) * 100.0)
    score_rating = min(100.0, max(0.0, (rat - 1000.0) / 800.0) * 100.0) if rat > 0 else 0.0
    score_streak = min(100.0, (strk / 30.0) * 100.0)

    perf_score = int((score_total * 0.40) + (score_medium * 0.20) + (score_hard * 0.15) + (score_rating * 0.15) + (score_streak * 0.10))
    perf_score = max(0, min(100, perf_score))

    # Interview Readiness — omit acceptance factor cleanly when genuine acceptance rate is absent
    if tot > 0:
        if acceptance_rate is not None:
            acc_component = min(100.0, max(0.0, acceptance_rate))
            interview_score = int((score_medium * 0.40) + (score_hard * 0.30) + (score_rating * 0.20) + (acc_component * 0.10))
        else:
            interview_score = int((score_medium * 0.45) + (score_hard * 0.35) + (score_rating * 0.20))
        interview_score = max(0, min(100, interview_score))
    else:
        interview_score = None

    # Placement Readiness Band
    if perf_score >= 80 or (med >= 100 and hrd >= 20):
        readiness = "Ready"
        readiness_score = 92
    elif perf_score >= 60 or (tot >= 120 and med >= 50):
        readiness = "On Track"
        readiness_score = 75
    elif perf_score >= 35 or tot >= 50:
        readiness = "Developing"
        readiness_score = 50
    else:
        readiness = "Attention"
        readiness_score = 25

    # Risk Assessment
    if tot < 30 or (rat > 0 and rat < 1200):
        risk_level = "High Risk"
        risk_score = 75
        priority = "Critical"
    elif tot < 80 or perf_score < 45:
        risk_level = "At Risk"
        risk_score = 45
        priority = "High"
    else:
        risk_level = "Safe"
        risk_score = 10
        priority = "Low"

    # Trend
    if (hrd > 10 and tot > 150) or rat >= 1500:
        trend = "UP"
    elif tot < 40:
        trend = "DOWN"
    else:
        trend = "STABLE"

    return {
        "performance_score": perf_score,
        "interview_readiness": interview_score,
        "placement_readiness": readiness,
        "placement_readiness_score": readiness_score,
        "risk_level": risk_level,
        "risk_score": risk_score,
        "improvement_priority": priority,
        "trend": trend
    }

@router.get("/student-intelligence/{student_id}")
def get_student_intelligence(
    student_id: int,
    department: Optional[str] = Query("all"),
    primary_language: Optional[str] = Query("all"),
    min_total: Optional[int] = Query(0),
    min_medium: Optional[int] = Query(0),
    min_hard: Optional[int] = Query(0),
    min_rating: Optional[int] = Query(0),
    min_acceptance: Optional[float] = Query(0.0),
    placement_readiness: Optional[str] = Query("all"),
    db: Session = Depends(get_db)
):
    """
    Canonical Student Intelligence Endpoint — 100% Backend Authoritative Deep Profile.
    Returns student details, normalized language proficiency list, coding statistics,
    activity heatmap & streaks, contest standing & rating history, badges, topics/skills,
    performance score, interview readiness score, HR decision summary, and dynamic selection reasons based on active HR search filters.
    """
    student = (
        db.query(Student)
        .options(
            joinedload(Student.department),
            joinedload(Student.stats)
        )
        .filter(Student.id == student_id)
        .first()
    )

    if not student:
        raise HTTPException(status_code=404, detail="Student record not found.")

    # 1. Profile & Sync State
    from backend.models import LeetCodeAccount
    sec_accounts_list = db.query(LeetCodeAccount).filter(LeetCodeAccount.student_id == student.id).all()
    formatted_sec_accounts = [
        {
            "id": a.id,
            "username": a.leetcode_username,
            "leetcode_username": a.leetcode_username,
            "profile_url": a.profile_url or f"https://leetcode.com/u/{a.leetcode_username}/"
        }
        for a in sec_accounts_list
    ]
    lc_prof = db.query(LeetCodeProfile).filter(LeetCodeProfile.student_id == student.id).first()
    probs = db.query(LeetCodeProblemStats).filter(LeetCodeProblemStats.student_id == student.id).first()
    p_stats = student.stats

    tot = (probs.total_solved if probs and probs.total_solved is not None else (p_stats.total_solved if p_stats else getattr(student, "total_solved", 0))) or 0
    easy = (probs.easy_solved if probs and probs.easy_solved is not None else (p_stats.easy_solved if p_stats else getattr(student, "easy_solved", 0))) or 0
    med = (probs.medium_solved if probs and probs.medium_solved is not None else (p_stats.medium_solved if p_stats else getattr(student, "medium_solved", 0))) or 0
    hrd = (probs.hard_solved if probs and probs.hard_solved is not None else (p_stats.hard_solved if p_stats else getattr(student, "hard_solved", 0))) or 0

    if easy + med + hrd > 0 and tot == 0:
        tot = easy + med + hrd

    easy_pct = round((easy / tot) * 100.0, 1) if tot > 0 else 0.0  # type: ignore
    med_pct = round((med / tot) * 100.0, 1) if tot > 0 else 0.0  # type: ignore
    hrd_pct = round((hrd / tot) * 100.0, 1) if tot > 0 else 0.0  # type: ignore

    # 2. Activity & Streaks
    lc_act = db.query(LeetCodeActivity).filter(LeetCodeActivity.student_id == student.id).first()

    tot_subs = (probs.total_submission_count if probs and probs.total_submission_count is not None else getattr(p_stats, "total_submissions", None))
    if tot_subs is None or tot_subs == 0:
        if lc_act and lc_act.submission_calendar_json:
            try:
                cal_map = json.loads(lc_act.submission_calendar_json)  # type: ignore
                tot_subs = sum(int(v) for v in cal_map.values())
            except Exception:
                tot_subs = 0
        else:
            tot_subs = 0

    raw_acc = (getattr(p_stats, "acceptance_rate", None) if p_stats else None) or getattr(student, "acceptance_rate", None)
    acc_rate: Optional[float] = float(raw_acc) if raw_acc is not None and float(raw_acc) > 0.0 else None  # type: ignore

    active_days = lc_act.total_active_days if (lc_act and lc_act.total_active_days is not None) else (p_stats.active_days if p_stats and p_stats.active_days is not None else 0)
    current_streak = lc_act.current_streak if (lc_act and lc_act.current_streak is not None) else (p_stats.max_streak if p_stats and p_stats.max_streak is not None else 0)
    longest_streak = lc_act.longest_streak if (lc_act and lc_act.longest_streak is not None) else current_streak

    # Calendar Parsing for Heatmap & Recent Activity Counts
    sub_7d = "N/A"
    sub_30d = "N/A"
    sub_90d = "N/A"
    sub_365d = "N/A"
    most_active_day = "N/A"
    heatmap_data = []

    if lc_act and lc_act.submission_calendar_json:
        try:
            cal_map = json.loads(lc_act.submission_calendar_json)  # type: ignore
            import time
            now_ts = int(time.time())
            s7 = now_ts - (7 * 86400)
            s30 = now_ts - (30 * 86400)
            s90 = now_ts - (90 * 86400)
            s365 = now_ts - (365 * 86400)

            c7, c30, c90, c365 = 0, 0, 0, 0
            max_day_cnt = 0
            max_day_ts = None

            for ts_str, cnt in cal_map.items():
                ts = int(ts_str)
                cnt_int = int(cnt)
                if ts >= s7: c7 += cnt_int
                if ts >= s30: c30 += cnt_int
                if ts >= s90: c90 += cnt_int
                if ts >= s365: c365 += cnt_int

                if cnt_int > max_day_cnt:
                    max_day_cnt = cnt_int
                    max_day_ts = ts

                dt_obj = datetime.datetime.fromtimestamp(ts)
                heatmap_data.append({"date": dt_obj.strftime("%Y-%m-%d"), "count": cnt_int})

            sub_7d = c7
            sub_30d = c30
            sub_90d = c90
            sub_365d = c365
            if max_day_ts:
                most_active_day = datetime.datetime.fromtimestamp(max_day_ts).strftime("%A, %b %d, %Y")
        except Exception:
            pass

    # 3. Languages
    primary_lang, lang_stats, lang_breakdown = resolve_language_stats_for_student(db, student.id)  # type: ignore

    # 4. Contest Standing & History (strictly authentic LeetCode rating only)
    contest = db.query(LeetCodeContest).filter(LeetCodeContest.student_id == student.id).first()
    raw_c_rating = (
        getattr(p_stats, "contest_rating", None)
        if p_stats and getattr(p_stats, "contest_rating", None) is not None
        else (contest.contest_rating if contest and contest.contest_rating is not None else getattr(student, "contest_rating", None))
    )
    c_rank = (getattr(p_stats, "contest_global_ranking", None) if p_stats and getattr(p_stats, "contest_global_ranking", None) is not None and int(getattr(p_stats, "contest_global_ranking", 0) or 0) > 0 else (contest.contest_global_ranking if contest and contest.contest_global_ranking is not None and int(getattr(contest, "contest_global_ranking", 0) or 0) > 0 else None))  # type: ignore
    c_attended = (getattr(p_stats, "attended_contests_count", None) if p_stats and getattr(p_stats, "attended_contests_count", None) is not None else (contest.attended_count if contest and contest.attended_count is not None else getattr(student, "contests_attended", None)))
    c_top_pct = contest.top_percentage if contest and contest.top_percentage is not None else None

    c_history_records = (
        db.query(LeetCodeContestRatingHistory)
        .filter(LeetCodeContestRatingHistory.student_id == student.id)
        .all()
    )

    contest_history = []
    best_rank = "N/A"
    avg_rank = "N/A"
    best_rating = "N/A"
    attended_hist_records = [
        h for h in c_history_records
        if (h.problems_solved or 0) > 0 or (h.attended and (h.contest_rank or 0) > 0)
    ] if c_history_records else []

    if c_history_records:
        # Filter for authentic attended contests or records with official ranking/rating
        authentic_records = [
            h for h in c_history_records
            if (h.problems_solved or 0) > 0 or (h.attended and (h.contest_rank or 0) > 0)
        ]
        if not authentic_records:
            authentic_records = c_history_records

        ranks = [h.contest_rank for h in authentic_records if h.contest_rank]
        ratings = [h.rating_after for h in authentic_records if h.rating_after]
        if ranks:
            best_rank = min(ranks)
            avg_rank = round(sum(ranks) / len(ranks), 1)  # type: ignore
        if ratings:
            best_rating = round(max(ratings), 1)  # type: ignore

        from backend.services.canonical_contest_engine import get_contest_sort_timestamp, derive_contest_datetime
        # Sort history: newest authentic contest date FIRST (descending)
        authentic_records.sort(
            key=get_contest_sort_timestamp,
            reverse=True
        )

        for h in authentic_records:
            c_dt = h.contest_start_time or derive_contest_datetime(h.contest_name)
            contest_history.append({
                "contest_name": h.contest_name,
                "contest_type": h.contest_type or ("biweekly" if "biweekly" in (h.contest_name or "").lower() else "weekly"),
                "date": c_dt.strftime("%Y-%m-%d") if c_dt else "N/A",
                "attended": h.attended,
                "problems_solved": h.problems_solved,
                "total_problems": h.total_problems,
                "contest_rank": f"#{h.contest_rank:,}" if h.contest_rank else "N/A",
                "rating_after": round(h.rating_after, 1) if h.rating_after else "N/A"  # type: ignore
            })

        if attended_hist_records:
            c_attended = max(c_attended or 0, len(attended_hist_records))

    c_rating = resolve_authentic_contest_rating(
        raw_c_rating,
        attended_contests=c_attended,
        contest_sync_status=getattr(p_stats, "contest_sync_status", None) if p_stats else None,
        status=getattr(p_stats, "sync_status", None) if p_stats else None,
    )
    if c_rating is None:
        c_rank = None

    # 5. Badges
    badge_records = db.query(LeetCodeBadge).filter(LeetCodeBadge.student_id == student.id).all()
    badges = [
        {
            "badge_id": b.badge_id,
            "display_name": b.display_name or b.badge_id,
            "icon_url": normalize_icon_url(b.icon_url),  # type: ignore
            "awarded_at": b.awarded_at.strftime("%Y-%m-%d") if b.awarded_at else None
        }
        for b in badge_records
    ]

    # 6. Topics & Skills
    topic_records = (
        db.query(LeetCodeTopicStats)
        .filter(LeetCodeTopicStats.student_id == student.id)
        .order_by(LeetCodeTopicStats.problems_solved.desc())
        .all()
    )
    topics = [
        {
            "topic_slug": t.topic_slug,
            "topic_name": t.topic_name or t.topic_slug.replace("-", " ").title(),
            "topic_tier": t.topic_tier or None,
            "problems_solved": t.problems_solved
        }
        for t in topic_records
    ]

    if not topics:
        topics = []
        skills = []
    else:
        adv = [t.topic_name or t.topic_slug.replace("-", " ").title() for t in topic_records if t.topic_tier == "advanced" or t.problems_solved >= 30]
        inter = [t.topic_name or t.topic_slug.replace("-", " ").title() for t in topic_records if t.topic_tier == "intermediate" or (10 <= t.problems_solved < 30)]
        fund = [t.topic_name or t.topic_slug.replace("-", " ").title() for t in topic_records if t.topic_tier == "fundamental" or (t.problems_solved < 10)]
        skills = [
            {"category": "Advanced", "items": adv[:8]},
            {"category": "Intermediate", "items": inter[:8]},
            {"category": "Fundamental", "items": fund[:8]}
        ]

    # 7. Submissions & Problems - Live fetch and upsert latest real-time submissions
    raw_user_target = (
        getattr(student, "primary_leetcode_id", None) or 
        getattr(student, "leetcode_url", None) or 
        getattr(student, "username", None) or 
        (str(lc_prof.canonical_username) if (lc_prof and lc_prof.canonical_username) else None)
    )
    c_sub_username, _, _ = extract_leetcode_username(str(raw_user_target) if raw_user_target else None)

    if c_sub_username:
        import httpx, asyncio, concurrent.futures
        from backend.leetcode_fetcher import fetch_recent_submissions

        async def _do_fetch_live_subs():
            async with httpx.AsyncClient(timeout=4.0, follow_redirects=True) as client:
                return await fetch_recent_submissions(c_sub_username, client=client, limit=20)

        try:
            with concurrent.futures.ThreadPoolExecutor(max_workers=1) as executor:
                future = executor.submit(lambda: asyncio.run(_do_fetch_live_subs()))
                res = future.result()

            if res.get("status") == "ok":
                subs_raw = res.get("data", {}).get("submissions", [])
                now_dt = datetime.datetime.now(datetime.timezone.utc)
                for sub in subs_raw:
                    tslug = sub.get("title_slug")
                    if not tslug:
                        continue
                    raw_ts = sub.get("submission_timestamp")
                    dt_val = datetime.datetime.fromtimestamp(raw_ts) if (raw_ts and isinstance(raw_ts, int) and raw_ts > 0) else now_dt

                    existing = db.query(LeetCodeSubmission).filter(
                        LeetCodeSubmission.student_id == student.id,
                        LeetCodeSubmission.title_slug == tslug,
                        LeetCodeSubmission.submission_timestamp == dt_val
                    ).first()
                    if not existing:
                        existing = LeetCodeSubmission(
                            student_id=student.id,
                            title_slug=tslug,
                            title=sub.get("title"),
                            lang=sub.get("lang"),
                            status_display=sub.get("status_display") or "—",
                            runtime_display=sub.get("runtime_display"),
                            memory_display=sub.get("memory_display"),
                            submission_timestamp=dt_val
                        )
                        db.add(existing)
                    else:
                        if not existing.lang and sub.get("lang"):
                            existing.lang = sub.get("lang")
                        if not existing.runtime_display and sub.get("runtime_display"):
                            existing.runtime_display = sub.get("runtime_display")
                        if not existing.memory_display and sub.get("memory_display"):
                            existing.memory_display = sub.get("memory_display")
                        if not existing.title and sub.get("title"):
                            existing.title = sub.get("title")

                db.commit()
        except Exception as exc:
            print(f"[LIVE SUBMISSIONS FETCH ERROR] student={student.id} username={c_sub_username}: {exc}")
            db.rollback()

    sub_records = (
        db.query(LeetCodeSubmission)
        .filter(LeetCodeSubmission.student_id == student.id)
        .order_by(LeetCodeSubmission.submission_timestamp.desc())
        .limit(20)
        .all()
    )

    recent_submissions = [
        {
            "title": s.title or s.title_slug.replace("-", " ").title(),
            "title_slug": s.title_slug,
            "language": normalize_language_name(s.lang),  # type: ignore
            "status": s.status_display or "—",
            "runtime": s.runtime_display or "N/A",
            "memory": s.memory_display or "N/A",
            "timestamp": s.submission_timestamp.strftime("%Y-%m-%d %H:%M") if s.submission_timestamp else "—"
        }
        for s in sub_records
    ]

    # 8. Scoring & Readiness
    scoring = compute_canonical_scoring(
        tot, easy, med, hrd,  # type: ignore
        c_rating or 0.0,  # type: ignore
        current_streak if isinstance(current_streak, int) else 0,
        acc_rate
    )

    # 9. Dynamic Selection Reasons Based on Active HR Filters
    dept_code = student.department.code if student.department else "—"
    dept_filter = str(department) if isinstance(department, str) else "all"  # type: ignore
    lang_filter = str(primary_language) if isinstance(primary_language, str) else "all"  # type: ignore
    
    min_tot_val = min_total if isinstance(min_total, int) else 0
    min_med_val = min_medium if isinstance(min_medium, int) else 0
    min_hrd_val = min_hard if isinstance(min_hard, int) else 0
    min_rat_val = min_rating if isinstance(min_rating, int) else 0
    try:
        min_acc_val = float(min_acceptance) if isinstance(min_acceptance, (int, float)) else 0.0
    except Exception:
        min_acc_val = 0.0

    selection_reasons = []
    if dept_filter != "all" and dept_code != "—" and dept_filter.lower() in dept_code.lower():
        selection_reasons.append(f" {dept_code} department requirement met")
    if lang_filter != "all" and (primary_lang.lower() == lang_filter.lower() or lang_breakdown.get(lang_filter, 0) > 0):
        lang_cnt = lang_breakdown.get(lang_filter, 0)
        selection_reasons.append(f" {lang_filter} requirement met — {lang_cnt} solved" if lang_cnt > 0 else f" {lang_filter} language requirement met")
    if min_tot_val > 0 and tot >= min_tot_val:
        selection_reasons.append(f" Total solved requirement met — {tot} solved (≥ {min_tot_val})")
    if min_med_val > 0 and med >= min_med_val:
        selection_reasons.append(f" Medium requirement met — {med} solved (≥ {min_med_val})")
    if min_hrd_val > 0 and hrd >= min_hrd_val:
        selection_reasons.append(f" Hard requirement met — {hrd} solved (≥ {min_hrd_val})")
    if min_rat_val > 0 and c_rating is not None and c_rating >= min_rat_val:
        selection_reasons.append(f" Contest rating requirement met — {int(round(c_rating))} (≥ {min_rat_val})")
    if min_acc_val > 0 and acc_rate is not None and acc_rate >= min_acc_val:
        selection_reasons.append(f" Acceptance requirement met — {round(acc_rate, 1)}% (≥ {min_acc_val}%)")

    if not selection_reasons:
        if tot > 0:
            selection_reasons.append(f" Verified problem-solving volume ({tot} problems solved)")
        if primary_lang not in ("N/A", "—", "Unknown"):
            primary_cnt = lang_breakdown.get(primary_lang, 0)
            selection_reasons.append(f" Primary language proficiency in {primary_lang} ({primary_cnt} solved)" if primary_cnt > 0 else f" Primary language proficiency in {primary_lang}")
        if med >= 50:
            selection_reasons.append(f" Strong medium problem solving capability ({med} medium solved)")
        if hrd >= 15:
            selection_reasons.append(f" Proven hard problem solving capability ({hrd} hard solved)")
        if c_rating and c_rating >= 1400:
            selection_reasons.append(f" Solid contest performance ({c_rating:.0f} rating)")

    # 10. Strengths & Areas to Watch
    strengths = []
    if tot >= 150: strengths.append(f" Strong problem-solving volume ({tot} total solved)")
    if med >= 50: strengths.append(f" Strong Medium problem performance ({med} solved)")
    if hrd >= 15: strengths.append(f" Proven Hard problem solving capability ({hrd} solved)")
    if c_rating and c_rating >= 1500: strengths.append(f" High contest rating ({c_rating:.0f})")
    if isinstance(current_streak, int) and current_streak >= 14: strengths.append(f" High activity consistency ({current_streak} day streak)")
    if acc_rate and acc_rate >= 50.0: strengths.append(f" Healthy submission acceptance rate ({acc_rate:.1f}%)")

    areas_to_watch = []
    if acc_rate and acc_rate < 40.0: areas_to_watch.append(f"Submission acceptance rate is below average ({acc_rate:.1f}%)")
    if not c_attended or c_attended == 0: areas_to_watch.append("Contest participation could improve")
    if hrd < 10 and med >= 50: areas_to_watch.append("Hard problem ratio is lower than Medium")
    if isinstance(current_streak, int) and current_streak < 3: areas_to_watch.append(f"Current activity streak is low ({current_streak} days)")

    # 11. HR Decision Summary
    perf_sc = scoring["performance_score"]
    cand_stars = "" if perf_sc >= 85 else ("" if perf_sc >= 70 else ("" if perf_sc >= 50 else ""))
    coding_eval = "Excellent" if tot >= 300 else ("Strong" if tot >= 150 else ("Moderate" if tot >= 60 else "Needs Improvement"))
    contest_eval = "Strong" if (c_rating and c_rating >= 1500) else ("Moderate" if (c_rating and c_rating >= 1200) else "N/A")
    consistency_eval = "Excellent" if (isinstance(current_streak, int) and current_streak >= 14) else ("Good" if (isinstance(active_days, int) and active_days >= 30) else "Moderate")

    recommended_for = []
    if perf_sc >= 70 and med >= 50:
        recommended_for.extend(["Technical Screening", "Product Company"])
    else:
        recommended_for.extend(["Service Company", "Skill Mentorship"])

    # 12. Cohort / Institutional Context
    college_rank = "N/A"
    dept_rank = "N/A"
    year_rank = "N/A"
    section_rank = "N/A"

    prog = db.query(WeeklyStudentProgress).filter(WeeklyStudentProgress.student_id == student.id).order_by(WeeklyStudentProgress.id.desc()).first()
    if prog:
        college_rank = f"#{prog.college_rank}" if prog.college_rank else "N/A"
        dept_rank = f"#{prog.dept_rank}" if prog.dept_rank else "N/A"
        year_rank = f"#{prog.year_rank}" if prog.year_rank else "N/A"
        section_rank = f"#{prog.section_rank}" if prog.section_rank else "N/A"

    # Total counts for context benchmarks (excluding synthetic test accounts)
    real_clauses = get_test_student_exclusion_clauses(Student)
    dept_count = db.query(Student).filter(Student.department_id == student.department_id, Student.is_active == True, *real_clauses).count()
    college_count = db.query(Student).filter(Student.is_active == True, *real_clauses).count()
    year_count = db.query(Student).filter(Student.year_level == student.year_level, Student.is_active == True, *real_clauses).count()

    # 13. Data Quality & Sync Info
    last_synced_dt = getattr(probs, "fetched_at", None) or getattr(p_stats, "last_successful_sync", None) or (lc_prof.last_synced_at if lc_prof else None)
    last_synced_str = last_synced_dt.strftime("%Y-%m-%d %H:%M IST") if last_synced_dt else "Not Synced"

    username = getattr(student, "username", None) or getattr(student, "primary_leetcode_id", None) or None
    sync_state_str = lc_prof.sync_state if lc_prof and lc_prof.sync_state else (p_stats.sync_status if p_stats and p_stats.sync_status else "PENDING")

    return {
        "status": "success",
        "student": {
            "id": student.id,
            "name": student.name,
            "reg_no": getattr(student, "reg_no", None) or "—",
            "roll_no": getattr(student, "roll_no", None) or getattr(student, "reg_no", None) or "—",
            "username": username,
            "leetcode_url": resolve_student_leetcode_url(student),
            "department": student.department.name if student.department else "—",
            "dept_code": dept_code,
            "degree": getattr(student, "degree", None) or "—",
            "batch": getattr(student, "batch", None) or derive_student_batch_and_year(student.reg_no, student.batch, student.year_level)[0],  # type: ignore
            "year_level": derive_student_batch_and_year(student.reg_no, student.batch, student.year_level)[1],  # type: ignore
            "section": extract_section_name(student),
            "accommodation": getattr(student, "accommodation", None),
            "twelfth_cutoff": getattr(student, "twelfth_cutoff", None),
            "institutional_email": getattr(student, "institutional_email", None),
            "email": getattr(student, "email", None),
            "phone_number": getattr(student, "phone_number", None),
            "whatsapp_verified": getattr(student, "whatsapp_verified", False),
            "codeforces_username": getattr(student, "codeforces_username", None),
            "hackerrank_username": getattr(student, "hackerrank_username", None),
            "college_rank": college_rank,
            "dept_rank": dept_rank,
            "year_rank": year_rank,
            "section_rank": section_rank,
            "last_synced": last_synced_str,
            "data_freshness": "Fresh" if (last_synced_dt and (datetime.datetime.now(datetime.timezone.utc) - last_synced_dt.replace(tzinfo=datetime.timezone.utc)).total_seconds() < 172800) else "Stale",
            "secondary_accounts": formatted_sec_accounts,
            "leetcode_accounts": formatted_sec_accounts,
            "fetch_status": sync_state_str
        },
        "cohort_context": {
            "college_rank": college_rank,
            "dept_rank": dept_rank,
            "year_rank": year_rank,
            "section_rank": section_rank,
            "college_student_count": college_count,
            "dept_student_count": dept_count,
            "year_student_count": year_count,
        },
        "coding": {
            "total_solved": tot,
            "easy_solved": easy,
            "medium_solved": med,
            "hard_solved": hrd,
            "easy_pct": easy_pct,
            "medium_pct": med_pct,
            "hard_pct": hrd_pct,
            "acceptance_rate": f"{round(acc_rate, 2)}%" if acc_rate is not None else "N/A",
            "total_submissions": tot_subs,
            "accepted_submissions": tot if tot > 0 else "N/A",
            "active_days": active_days,
            "current_streak": current_streak,
            "longest_streak": longest_streak
        },
        "languages": lang_stats,
        "primary_language": primary_lang,
        "activity": {
            "active_days": active_days,
            "current_streak": current_streak,
            "longest_streak": longest_streak,
            "sub_7d": sub_7d,
            "sub_30d": sub_30d,
            "sub_90d": sub_90d,
            "sub_365d": sub_365d,
            "most_active_day": most_active_day,
            "heatmap": heatmap_data
        },
        "submissions": recent_submissions,
        "recent_submissions": recent_submissions,
        "problems": recent_submissions,  # type: ignore
        "contests": {
            "contest_rating": int(round(c_rating)) if c_rating is not None else "N/A",  # type: ignore
            "global_rank": f"#{c_rank:,}" if c_rank is not None else "N/A",
            "contests_attended": c_attended if c_attended is not None else "N/A",
            "top_percentage": f"{c_top_pct:.1f}%" if c_top_pct is not None else "N/A",
            "best_rank": f"#{best_rank:,}" if isinstance(best_rank, int) else "N/A",
            "avg_rank": f"#{avg_rank:,}" if isinstance(avg_rank, (int, float)) else "N/A",
            "best_rating": best_rating
        },
        "contest_history": contest_history,
        "badges": badges,
        "skills": skills,
        "topics": topics,
        "performance": {
            "score": scoring["performance_score"],
            "interview_readiness": scoring["interview_readiness"] if scoring["interview_readiness"] is not None else "N/A",
            "placement_readiness": scoring["placement_readiness"],
            "placement_readiness_score": scoring["placement_readiness_score"],
            "risk_level": scoring["risk_level"],
            "trend": scoring["trend"]
        },
        "placement": {
            "readiness": scoring["placement_readiness"],
            "performance_score": scoring["performance_score"],
            "interview_readiness": scoring["interview_readiness"] if scoring["interview_readiness"] is not None else "N/A",
            "risk_level": scoring["risk_level"],
            "trend": scoring["trend"]
        },
        "risk": {
            "level": scoring["risk_level"],
            "score": scoring["risk_score"],
            "priority": scoring["improvement_priority"]
        },
        "trend": scoring["trend"],
        "selection_reasons": selection_reasons,
        "strengths": strengths,
        "areas_to_watch": areas_to_watch,
        "hr_decision": {
            "candidate_strength": cand_stars,
            "coding_eval": coding_eval,
            "contest_eval": contest_eval,
            "consistency_eval": consistency_eval,
            "readiness_eval": scoring["placement_readiness"],
            "recommended_for": recommended_for
        },
        "data_quality": {
            "profile_verified": bool(lc_prof and lc_prof.verification_status == "PROFILE_VERIFIED"),
            "coding_verified": bool(probs is not None or p_stats is not None),
            "language_verified": len(lang_stats) > 0,
            "contest_verified": bool(contest is not None or len(contest_history) > 0),
            "activity_verified": lc_act is not None,
            "warnings": []
        },
        "fetch_details": {
            "fetch_duration": f"{p_stats.fetch_duration:.1f} sec" if (p_stats and getattr(p_stats, "fetch_duration", None)) else "N/A",
            "records_fetched": tot + len(lang_stats) + len(contest_history) + len(badges),
            "records_updated": tot,
            "records_skipped": 0,
            "warnings": 0,
            "status": sync_state_str,
            "last_synced": last_synced_str
        },
        # Backwards compatibility fields for existing UI components
        "coding_metrics": {
            "total_solved": tot,
            "easy_solved": easy,
            "medium_solved": med,
            "hard_solved": hrd,
            "acceptance_rate": f"{round(acc_rate, 2)}%" if acc_rate is not None else "N/A",
            "total_submissions": tot_subs,
            "active_days": active_days,
            "current_streak": current_streak
        },  # type: ignore
        "contest_metrics": {
            "contest_rating": int(round(c_rating)) if c_rating is not None else "N/A",  # type: ignore
            "global_rank": f"#{c_rank:,}" if c_rank is not None else "N/A",
            "contests_attended": c_attended if c_attended is not None else "N/A",
            "top_percentage": f"{c_top_pct:.1f}%" if c_top_pct is not None else "N/A"
        },
        "performance_score": scoring["performance_score"],
        "placement_readiness": scoring["placement_readiness"],
        "placement_readiness_score": scoring["placement_readiness_score"],
        "interview_readiness": scoring["interview_readiness"] if scoring["interview_readiness"] is not None else "N/A",
        "last_synced": last_synced_str
    }

@router.post("/refresh-student/{student_id}")
async def refresh_student_intelligence(
    student_id: int,
    request: Request,
    db: Session = Depends(get_db)
):
    """
    Triggers single-student canonical fetch pipeline using existing LeetCode fetch engine.
    Validates, updates database, recomputes rankings, and returns refreshed deep profile.
    """
    student = db.query(Student).filter(Student.id == student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student record not found.")

    import httpx
    import asyncio
    from backend.services.canonical_sync_pipeline import _sync_single_student_canonical
    from backend.config import settings

    sem = asyncio.Semaphore(1)
    lock = asyncio.Lock()
    job_id = f"MANUAL_REFRESH_{student.id}_{int(datetime.datetime.now(datetime.timezone.utc).timestamp())}"

    timeout_cfg = httpx.Timeout(
        connect=settings.LEETCODE_CONNECT_TIMEOUT,
        read=settings.LEETCODE_READ_TIMEOUT,
        write=settings.LEETCODE_CONNECT_TIMEOUT,
        pool=settings.LEETCODE_CONNECT_TIMEOUT
    )

    async with httpx.AsyncClient(timeout=timeout_cfg, follow_redirects=True, http2=False) as client:
        await _sync_single_student_canonical(
            student=student,
            client=client,
            sem=sem,
            lock=lock,
            job_id=job_id,
            progress_callback=None,
            run_optional_phases=True,
            sync_mode="SINGLE_STUDENT_REFRESH",
            db_session=db
        )
  # type: ignore
    # Return refreshed intelligence payload
    return get_student_intelligence(student_id=student.id, db=db)


@router.get("/candidates")
def search_candidates(
    request: Request,
    department: Optional[str] = Query("all"),
    year_level: Optional[str] = Query("all"),
    batch: Optional[str] = Query("all"),
    section: Optional[str] = Query("all"),
    primary_language: Optional[str] = Query("all"),
    min_total: Optional[int] = Query(0),
    min_medium: Optional[int] = Query(0),
    min_hard: Optional[int] = Query(0),
    min_rating: Optional[int] = Query(0),
    min_acceptance: Optional[float] = Query(0.0),
    placement_readiness: Optional[str] = Query("all"),
    risk_level: Optional[str] = Query("all"),
    profile_class: Optional[str] = Query("all"),
    accommodation: Optional[str] = Query("all"),
    min_twelfth_cutoff: Optional[float] = Query(0.0),
    search: Optional[str] = Query(""),
    top_n: Optional[int] = Query(10000),
    db: Session = Depends(get_db)
):
    """
    Unified, performant candidate search endpoint for HR Candidate Finder.
    """
    current_user = get_current_user_optional(request, db) if request else None
    
    from backend.constants import get_test_student_exclusion_clauses
    query = (
        db.query(Student)
        .options(
            joinedload(Student.department),
            joinedload(Student.stats)
        )
        .filter((Student.is_active == True) | (Student.is_active.is_(None)), *get_test_student_exclusion_clauses(Student))
    )

    if current_user:
        query = apply_role_based_student_filter(query, current_user, db)  # type: ignore
  # type: ignore
    dept_str = str(department or "all")  # type: ignore
    year_str = str(year_level or "all")  # type: ignore
    batch_str = str(batch or "all")  # type: ignore
    sec_str = str(section or "all")  # type: ignore
    lang_str = str(primary_language or "all")  # type: ignore
    ready_str = str(placement_readiness or "all")  # type: ignore
    risk_str = str(risk_level or "all")  # type: ignore
    class_str = str(profile_class or "all")  # type: ignore
    acc_str = str(accommodation or "all").strip()  # type: ignore
  # type: ignore
    min_tot_int = int(min_total) if min_total is not None and str(min_total).isdigit() else 0  # type: ignore
    min_med_int = int(min_medium) if min_medium is not None and str(min_medium).isdigit() else 0  # type: ignore
    min_hrd_int = int(min_hard) if min_hard is not None and str(min_hard).isdigit() else 0  # type: ignore
    min_rat_int = int(min_rating) if min_rating is not None and str(min_rating).isdigit() else 0  # type: ignore
    try:
        min_acc_flt = float(min_acceptance) if min_acceptance is not None else 0.0
    except (ValueError, TypeError):
        min_acc_flt = 0.0

    try:
        min_cutoff_flt = float(min_twelfth_cutoff) if min_twelfth_cutoff is not None else 0.0
    except (ValueError, TypeError):
        min_cutoff_flt = 0.0

    if dept_str != "all":
        if dept_str.isdigit():
            query = query.filter(Student.department_id == int(dept_str))
        else:
            clean_dept = dept_str.replace("(", "").replace(")", "").replace("-", "").replace(" ", "")
            from sqlalchemy import or_
            query = query.join(Student.department).filter(
                or_(
                    Department.code.ilike(f"%{dept_str}%"),
                    Department.name.ilike(f"%{dept_str}%"),
                    Department.code.ilike(f"%{clean_dept}%"),
                    Department.name.ilike(f"%{clean_dept}%")
                )
            )

    if year_str != "all":
        y_upper = year_str.upper().strip()
        y_variants = [year_str]
        if "IV" in y_upper or "4" in y_upper:
            y_variants = ["IV", "IV Year", "4", "4th Year", "4th", "YR 4", "YEAR 4"]
        elif "III" in y_upper or "3" in y_upper:
            y_variants = ["III", "III Year", "3", "3rd Year", "3rd", "YR 3", "YEAR 3"]
        elif "II" in y_upper or "2" in y_upper:
            y_variants = ["II", "II Year", "2", "2nd Year", "2nd", "YR 2", "YEAR 2"]
        elif "I" in y_upper or "1" in y_upper:
            y_variants = ["I", "I Year", "1", "1st Year", "1st", "YR 1", "YEAR 1"]
        
        query = query.filter(Student.year_level.in_(y_variants))
  # type: ignore
    if batch_str != "all":
        query = query.filter(getattr(Student, "batch", "") == batch_str)  # type: ignore

    if acc_str != "all":
        if acc_str.lower() in ("hostel", "hosteller"):
            query = query.filter(Student.accommodation.ilike("%hostel%"))
        elif acc_str.lower() in ("day scholar", "dayscholar", "day_scholar"):
            query = query.filter(Student.accommodation.ilike("%day%"))
        else:
            query = query.filter(Student.accommodation.ilike(f"%{acc_str}%"))

    if min_cutoff_flt > 0.0:
        query = query.filter(Student.twelfth_cutoff >= min_cutoff_flt)

    # Section filtering done post-fetch or safely ignored if not defined on student object
    if sec_str != "all":
        pass  # Filtered per student below  # type: ignore

    search_str = str(search or "").strip()  # type: ignore
    if search_str:
        s = f"%{search_str}%"
        query = query.filter(
            (Student.name.ilike(s)) |
            (Student.reg_no.ilike(s)) |
            (Student.username.ilike(s))
        )

    students = query.all()

    # Bulk fetch metrics for all queried students to optimize performance and ensure 100% data correctness
    student_ids = [st.id for st in students]

    lang_map = {}
    if student_ids:
        lang_records = (
            db.query(LeetCodeLanguageStats)
            .filter(LeetCodeLanguageStats.student_id.in_(student_ids))
            .order_by(LeetCodeLanguageStats.student_id, LeetCodeLanguageStats.problems_solved.desc())
            .all()
        )
        for lr in lang_records:  # type: ignore
            if lr.student_id not in lang_map and lr.problems_solved > 0:
                lang_map[lr.student_id] = normalize_language_name(lr.language_name)  # type: ignore
        
        # Fallback to LeetCodeSubmission table for any students with missing language stats
        missing_ids = [sid for sid in student_ids if sid not in lang_map]
        if missing_ids:
            sub_records = (
                db.query(LeetCodeSubmission)
                .filter(LeetCodeSubmission.student_id.in_(missing_ids))
                .order_by(LeetCodeSubmission.student_id, LeetCodeSubmission.submission_timestamp.desc())
                .all()
            )
            for sr in sub_records:  # type: ignore
                if sr.student_id not in lang_map and sr.lang:
                    lang_map[sr.student_id] = normalize_language_name(sr.lang)  # type: ignore

        # Leave missing primary language unpopulated so it renders honestly as "—"

    contest_map = {}
    if student_ids:
        contest_records = db.query(LeetCodeContest).filter(LeetCodeContest.student_id.in_(student_ids)).all()
        contest_map = {c.student_id: c for c in contest_records}

    prob_map = {}
    if student_ids:
        prob_records = db.query(LeetCodeProblemStats).filter(LeetCodeProblemStats.student_id.in_(student_ids)).all()
        prob_map = {p.student_id: p for p in prob_records}

    act_map = {}
    if student_ids:
        act_records = db.query(LeetCodeActivity).filter(LeetCodeActivity.student_id.in_(student_ids)).all()
        act_map = {a.student_id: a for a in act_records}

    results = []
    for st in students:
        stats = st.stats
        probs = prob_map.get(st.id)
        contest = contest_map.get(st.id)
        act = act_map.get(st.id)

        tot = (probs.total_solved if probs and probs.total_solved is not None else (stats.total_solved if stats else getattr(st, "total_solved", 0))) or 0
        easy = (probs.easy_solved if probs and probs.easy_solved is not None else (stats.easy_solved if stats else getattr(st, "easy_solved", 0))) or 0
        med = (probs.medium_solved if probs and probs.medium_solved is not None else (stats.medium_solved if stats else getattr(st, "medium_solved", 0))) or 0
        hrd = (probs.hard_solved if probs and probs.hard_solved is not None else (stats.hard_solved if stats else getattr(st, "hard_solved", 0))) or 0

        if easy + med + hrd > 0 and tot == 0:
            tot = easy + med + hrd

        active_days = act.total_active_days if (act and act.total_active_days is not None) else (stats.active_days if stats and stats.active_days is not None else 0)
        streak = act.current_streak if (act and act.current_streak is not None) else (stats.max_streak if stats and stats.max_streak is not None else 0)

        tot_subs = (probs.total_submission_count if probs and probs.total_submission_count is not None else getattr(stats, "total_submissions", None))
        if (tot_subs is None or tot_subs == 0) and act and act.submission_calendar_json:  # type: ignore
            try:
                cal_m = json.loads(act.submission_calendar_json)  # type: ignore
                tot_subs = sum(int(v) for v in cal_m.values())
            except Exception:
                tot_subs = 0
        tot_subs = tot_subs or 0

        raw_c_rating = (
            getattr(stats, "contest_rating", None)
            if stats and getattr(stats, "contest_rating", None) is not None
            else (contest.contest_rating if contest and contest.contest_rating is not None else getattr(st, "contest_rating", None))
        )
        c_attended = contest.attended_count if contest and contest.attended_count is not None else (getattr(stats, "attended_contests_count", None) if stats else getattr(st, "contests_attended", None))
        c_rating = resolve_authentic_contest_rating(
            raw_c_rating,
            attended_contests=c_attended,
            contest_sync_status=getattr(stats, "contest_sync_status", None) if stats else None,
            status=getattr(stats, "sync_status", None) if stats else None,
        )
        c_rank = (
            (stats.contest_global_ranking if stats and stats.contest_global_ranking and int(getattr(stats, "contest_global_ranking", 0) or 0) > 0 else None)  # type: ignore
            or (contest.contest_global_ranking if contest and contest.contest_global_ranking and int(getattr(contest, "contest_global_ranking", 0) or 0) > 0 else None)  # type: ignore
        ) if c_rating is not None else None
        c_top_pct = contest.top_percentage if contest and contest.top_percentage is not None else None

        raw_acc = (getattr(stats, "acceptance_rate", None) if stats else None) or getattr(st, "acceptance_rate", None)
        acc: Optional[float] = float(raw_acc) if raw_acc is not None and float(raw_acc) > 0.0 else None  # type: ignore

        primary_lang = lang_map.get(st.id, "—")
        dept_code = st.department.code if st.department else "—"
        username = getattr(st, "username", None) or getattr(st, "primary_leetcode_id", None) or ""  # type: ignore

        scoring = compute_canonical_scoring(tot, easy, med, hrd, c_rating or 0.0, streak, acc)  # type: ignore

        # Profile Class
        if tot >= 300:
            p_class = "Advanced"
        elif tot >= 150:
            p_class = "Strong"
        elif tot >= 60:
            p_class = "Developing"
        else:
            p_class = "Beginner"

        # Apply filters
        if tot < min_tot_int: continue
        if med < min_med_int: continue
        if hrd < min_hrd_int: continue
        if min_rat_int > 0 and (c_rating or 0.0) < min_rat_int: continue
        if min_acc_flt > 0.0 and (acc or 0.0) < min_acc_flt: continue
        if lang_str != "all" and primary_lang.lower() != lang_str.lower(): continue
        if sec_str != "all" and (extract_section_name(st) or "").lower() != sec_str.lower(): continue
        if ready_str != "all":
            r_req = ready_str.lower()
            r_cand = scoring["placement_readiness"].lower()
            if r_req in ("ready", "ready"):
                if r_cand not in ("ready", "ready"): continue
            elif r_req in ("on track", "near-ready", "near ready"):
                if r_cand not in ("on track", "near-ready", "near ready"): continue
            elif r_req in ("developing", "developing"):
                if r_cand not in ("developing", "developing"): continue
            elif r_req in ("attention", "not-ready", "not ready", "needs attention"):
                if r_cand not in ("attention", "not-ready", "not ready", "needs attention"): continue
            elif r_cand != r_req:
                continue
        if risk_str != "all" and scoring["risk_level"].lower() != risk_str.lower(): continue
        if class_str != "all" and p_class.lower() != class_str.lower(): continue

        url = resolve_student_leetcode_url(st)

        results.append({
            "id": st.id,
            "name": st.name,
            "reg_no": getattr(st, "reg_no", None) or "—",
            "roll_no": getattr(st, "roll_no", None) or getattr(st, "reg_no", None) or "—",
            "username": username,
            "leetcode_url": url,
            "department": st.department.name if st.department else "—",
            "dept_code": dept_code,  # type: ignore
            "degree": getattr(st, "degree", None) or "—",  # type: ignore
            "batch": getattr(st, "batch", None) or derive_student_batch_and_year(st.reg_no, st.batch, st.year_level)[0],  # type: ignore
            "year_level": derive_student_batch_and_year(st.reg_no, st.batch, st.year_level)[1],  # type: ignore
            "section": extract_section_name(st),
            "primary_language": primary_lang,
            "total_solved": tot,
            "easy_solved": easy,
            "medium_solved": med,
            "hard_solved": hrd,
            "acceptance_rate": round(acc, 2) if acc is not None else None,
            "total_submissions": tot_subs,
            "active_days": active_days,  # type: ignore
            "current_streak": streak,
            "contest_rating": int(round(c_rating)) if c_rating is not None else None,  # type: ignore
            "global_rank": f"#{c_rank:,}" if c_rank is not None else "N/A",
            "contests_attended": c_attended if c_attended is not None else "N/A",
            "contest_top_pct": c_top_pct,
            "performance_score": scoring["performance_score"],
            "interview_readiness": scoring["interview_readiness"] if scoring["interview_readiness"] is not None else "N/A",
            "placement_readiness": scoring["placement_readiness"],
            "placement_readiness_score": scoring["placement_readiness_score"],
            "risk_level": scoring["risk_level"],
            "improvement_priority": scoring["improvement_priority"],
            "trend": scoring["trend"],
            "profile_class": p_class,
            "accommodation": getattr(st, "accommodation", None) or "N/A",
            "twelfth_cutoff": getattr(st, "twelfth_cutoff", None)
        })

    # Sort default by total_solved desc
    results.sort(key=lambda x: x["total_solved"], reverse=True)

    total_matching = len(results)
  # type: ignore
    try:
        top_n_int = int(top_n) if top_n is not None and str(top_n).isdigit() else 10000  # type: ignore
    except (ValueError, TypeError):
        top_n_int = 10000

    if top_n_int > 0 and len(results) > top_n_int:
        results = results[:top_n_int]

    return {
        "status": "success",
        "total_matching": total_matching,
        "total_count": len(results),
        "candidates": results
    }

class ExportExcelPayload(BaseModel):
    candidates: List[Dict[str, Any]]
    filters_desc: Optional[str] = "All Candidates"

def clean_cell_value(val: Any) -> Any:
    if val is None:
        return ""
    if isinstance(val, bool):
        return "Yes" if val else "No"
    if isinstance(val, (int, float)):
        return val
    if isinstance(val, (list, tuple, set)):
        return ", ".join(str(clean_cell_value(x)) for x in val if x is not None)
    val_s = str(val).strip()
    if val_s.endswith("%"):
        try:
            num = float(val_s.rstrip("%").strip())
            return num / 100.0 if num > 1.0 or num == 0.0 else num
        except ValueError:
            pass
    if val_s.replace(".", "", 1).replace("-", "", 1).isdigit():
        try:
            if "." in val_s:
                return float(val_s)
            else:
                return int(val_s)
        except ValueError:
            pass
    return val_s

def _safe_int(val, default: int = 0) -> int:
    if val is None or val == "" or str(val).strip().upper() in ("N/A", "NONE", "—", "-"):
        return default
    try:
        return int(float(str(val).strip()))
    except (ValueError, TypeError):
        return default

def _safe_float(val, default: float = 0.0) -> float:
    if val is None or val == "" or str(val).strip().upper() in ("N/A", "NONE", "—", "-"):
        return default
    try:
        return float(str(val).strip())
    except (ValueError, TypeError):
        return default

def generate_hr_candidate_finder_excel(candidates: List[Dict[str, Any]], filters_desc: str = "All Candidates") -> bytes:
    """
    Generates a professional multi-sheet Management Report Excel Workbook matching Nandha Intelligence standard.
    Includes Student Intelligence, Student Overview, Difficulty Analysis, and Department Performance Analysis.
    No HR terminology, performance scores, or risk/placement sheets included.
    """  # type: ignore
    wb = openpyxl.Workbook()
    wb.remove(wb.active)  # type: ignore

    NAVY_FILL = PatternFill(start_color="1B365D", end_color="1B365D", fill_type="solid")
    SUB_NAVY_FILL = PatternFill(start_color="2E5B88", end_color="2E5B88", fill_type="solid")
    GRAY_META_FILL = PatternFill(start_color="F1F5F9", end_color="F1F5F9", fill_type="solid")

    KPI_HDR_FILL = PatternFill(start_color="1B365D", end_color="1B365D", fill_type="solid")
    KPI_VAL_FILL = PatternFill(start_color="F0F4F9", end_color="F0F4F9", fill_type="solid")

    GRP_ID_FILL = PatternFill(start_color="1B365D", end_color="1B365D", fill_type="solid")
    GRP_SOLVE_FILL = PatternFill(start_color="1E4620", end_color="1E4620", fill_type="solid")
    GRP_CONTEST_FILL = PatternFill(start_color="4A154B", end_color="4A154B", fill_type="solid")

    ALT_ROW_FILL = PatternFill(start_color="F8FAFC", end_color="F8FAFC", fill_type="solid")

    _THIN_SIDE = Side(style='thin', color='000000')
    _THIN_BORDER = Border(left=_THIN_SIDE, right=_THIN_SIDE, top=_THIN_SIDE, bottom=_THIN_SIDE)

    ALIGN_CENTER = Alignment(horizontal="center", vertical="center", wrap_text=True)
    ALIGN_LEFT = Alignment(horizontal="left", vertical="center", wrap_text=True)

    FONT_TITLE = Font(name="Times New Roman", size=15, bold=True, color="FFFFFF")
    FONT_SUBTITLE = Font(name="Times New Roman", size=9.5, italic=True, color="FFFFFF")
    FONT_META = Font(name="Times New Roman", size=8.5, bold=True, color="475569")
    FONT_HEADER = Font(name="Times New Roman", size=9.5, bold=True, color="FFFFFF")
    FONT_DATA = Font(name="Times New Roman", size=9.5)
    FONT_DATA_BOLD = Font(name="Times New Roman", size=9.5, bold=True)

    tot_cnt = len(candidates)
    avg_tot = round(sum(_safe_float(c.get("total_solved", 0)) for c in candidates) / tot_cnt, 1) if tot_cnt > 0 else 0
    acc_vals = [_safe_float(c.get("acceptance_rate"), -1.0) for c in candidates if c.get("acceptance_rate") is not None and _safe_float(c.get("acceptance_rate"), 0.0) > 0]
    avg_acc = round(sum(acc_vals) / len(acc_vals), 1) if acc_vals else None
    rat_vals = [_safe_float(c.get("contest_rating"), -1.0) for c in candidates if c.get("contest_rating") is not None and _safe_float(c.get("contest_rating"), 0.0) > 0]
    avg_rat = round(sum(rat_vals) / len(rat_vals), 1) if rat_vals else "—"

    date_str = now_ist().strftime("%d %b %Y, %I:%M %p IST")

    # ==========================================
    # SHEET 1: Student Intelligence (Main Executive Report)
    # ==========================================
    ws1 = wb.create_sheet(title="Student Intelligence")
    ws1.sheet_view.showGridLines = True
    ws1.page_setup.orientation = ws1.ORIENTATION_LANDSCAPE
    ws1.page_setup.fitToWidth = 1
    ws1.page_setup.fitToHeight = 0

    apply_master_college_identity(
        ws=ws1,
        report_title="MANAGEMENT EXECUTIVE SUMMARY REPORT",
        department="ALL",
        year="ALL",
        session_date=date_str,
        total_roster=tot_cnt,
        cols=22
    )

    kpis = [
        ("A", "E", 1, 5, "TOTAL STUDENTS", tot_cnt, False),
        ("F", "J", 6, 10, "AVG SOLVED", avg_tot, False),
        ("K", "O", 11, 15, "AVG CONTEST RATING", avg_rat, False),
        ("P", "V", 16, 22, "AVG ACCEPTANCE RATE", (avg_acc / 100.0) if (isinstance(avg_acc, (int, float)) and avg_acc is not None) else "—", isinstance(avg_acc, (int, float)) and avg_acc is not None)
    ]

    for c_start, c_end, col_s_idx, col_e_idx, lbl, val, is_pct in kpis:
        # Header Label (Row 7)
        ws1.merge_cells(f"{c_start}7:{c_end}7")
        for col_i in range(col_s_idx, col_e_idx + 1):
            cell = ws1.cell(row=7, column=col_i)
            cell.fill = KPI_HDR_FILL
            cell.border = _THIN_BORDER
        cl = ws1[f"{c_start}7"]
        cl.value = lbl
        cl.font = Font(name="Times New Roman", size=9, bold=True, color="FFFFFF")
        cl.alignment = ALIGN_CENTER

        # Value Container (Row 8)
        ws1.merge_cells(f"{c_start}8:{c_end}8")
        for col_i in range(col_s_idx, col_e_idx + 1):
            cell = ws1.cell(row=8, column=col_i)
            cell.fill = KPI_VAL_FILL
            cell.border = _THIN_BORDER
        cv = ws1[f"{c_start}8"]
        cv.value = val
        cv.font = Font(name="Times New Roman", size=15, bold=True, color="1B365D")
        cv.alignment = ALIGN_CENTER
        if is_pct:
            cv.number_format = '0.0%'

    ws1.row_dimensions[7].height = 20
    ws1.row_dimensions[8].height = 28
    ws1.row_dimensions[9].height = 10

    ws1.merge_cells("A10:H10")
    ws1["A10"] = "APPLIED CRITERIA & FILTERS"
    ws1["A10"].font = Font(name="Times New Roman", size=10, bold=True, color="1B365D")
    ws1["A10"].fill = PatternFill(start_color="E2E8F0", end_color="E2E8F0", fill_type="solid")
    ws1["A10"].alignment = ALIGN_LEFT
    ws1["A10"].border = _THIN_BORDER
    for col_i in range(2, 9):
        ws1.cell(row=10, column=col_i).border = _THIN_BORDER

    crit_list = [
        ("Applied Filter String", filters_desc),
        ("Total Exported Students", tot_cnt),
        ("Average Solved Count", avg_tot)
    ]
    for idx, (lbl, val) in enumerate(crit_list, start=11):
        # Merge columns 1 to 3 (A:C) for label so text is never cropped (width 49.5)
        ws1.merge_cells(start_row=idx, start_column=1, end_row=idx, end_column=3)
        c_lbl = ws1.cell(row=idx, column=1, value=lbl)
        c_lbl.font = FONT_DATA_BOLD
        c_lbl.alignment = ALIGN_LEFT
        for col_i in range(1, 4):
            ws1.cell(row=idx, column=col_i).border = _THIN_BORDER

        # Merge columns 4 to 8 (D:H) for value
        ws1.merge_cells(start_row=idx, start_column=4, end_row=idx, end_column=8)
        c_val = ws1.cell(row=idx, column=4, value=clean_cell_value(val))
        c_val.font = FONT_DATA
        c_val.alignment = ALIGN_LEFT
        for col_i in range(4, 9):
            ws1.cell(row=idx, column=col_i).border = _THIN_BORDER
        ws1.row_dimensions[idx].height = 20

    tot_easy = sum(_safe_int(c.get("easy_solved", 0)) for c in candidates)
    tot_med = sum(_safe_int(c.get("medium_solved", 0)) for c in candidates)
    tot_hrd = sum(_safe_int(c.get("hard_solved", 0)) for c in candidates)

    ws1["U10"] = "Difficulty"; ws1["V10"] = "Problems"
    ws1["U10"].font = FONT_DATA_BOLD; ws1["V10"].font = FONT_DATA_BOLD
    ws1["U10"].border = _THIN_BORDER; ws1["V10"].border = _THIN_BORDER

    ws1["U11"] = "Easy"; ws1["U11"].font = FONT_DATA; ws1["U11"].border = _THIN_BORDER
    ws1["V11"] = tot_easy; ws1["V11"].font = FONT_DATA_BOLD; ws1["V11"].border = _THIN_BORDER

    ws1["U12"] = "Medium"; ws1["U12"].font = FONT_DATA; ws1["U12"].border = _THIN_BORDER
    ws1["V12"] = tot_med; ws1["V12"].font = FONT_DATA_BOLD; ws1["V12"].border = _THIN_BORDER

    ws1["U13"] = "Hard"; ws1["U13"].font = FONT_DATA; ws1["U13"].border = _THIN_BORDER
    ws1["V13"] = tot_hrd; ws1["V13"].font = FONT_DATA_BOLD; ws1["V13"].border = _THIN_BORDER

    chart2 = BarChart()
    chart2.type = "col"
    chart2.style = 11
    chart2.title = "Problem Difficulty Breakdown"
    chart2.y_axis.title = "Total Solved"
    chart2.x_axis.title = "Difficulty"
    data2 = Reference(ws1, min_col=22, min_row=10, max_row=13)
    cats2 = Reference(ws1, min_col=21, min_row=11, max_row=13)
    chart2.add_data(data2, titles_from_data=True)
    chart2.set_categories(cats2)
    chart2.width = 13; chart2.height = 7.5
    ws1.add_chart(chart2, "W10")

    ws1.row_dimensions[14].height = 10

    ws1.merge_cells("A15:I15")
    ws1["A15"] = "ACADEMIC & IDENTIFIER INFO"; ws1["A15"].font = FONT_HEADER; ws1["A15"].fill = GRP_ID_FILL; ws1["A15"].alignment = ALIGN_CENTER
    ws1.merge_cells("J15:R15")
    ws1["J15"] = "LEETCODE SOLVING & ACTIVITY"; ws1["J15"].font = FONT_HEADER; ws1["J15"].fill = GRP_SOLVE_FILL; ws1["J15"].alignment = ALIGN_CENTER
    ws1.merge_cells("S15:V15")
    ws1["S15"] = "CONTEST METRICS"; ws1["S15"].font = FONT_HEADER; ws1["S15"].fill = GRP_CONTEST_FILL; ws1["S15"].alignment = ALIGN_CENTER

    ws1.row_dimensions[15].height = 20

    headers1 = [
        "Rank", "Student Name", "Register No", "Roll No", "Department", "Degree", "Batch", "Section", "12th Cutoff",
        "Primary Language", "Total Solved", "Easy", "Medium", "Hard", "Acceptance %", "Submissions", "Current Streak", "Active Days",
        "Contest Rating", "Global Rank", "Contests Attended", "Top %"
    ]

    for c_idx, h in enumerate(headers1, start=1):
        cell = ws1.cell(row=16, column=c_idx, value=h)
        cell.font = FONT_HEADER; cell.fill = SUB_NAVY_FILL; cell.alignment = ALIGN_CENTER; cell.border = _THIN_BORDER

    ws1.row_dimensions[16].height = 24

    for i, c in enumerate(candidates):
        r_idx = 17 + i
        tot = _safe_int(c.get("total_solved", 0))
        rat = _safe_float(c.get("contest_rating", 0))

        rat_num = rat if rat > 0 else "—"
        rank_str = clean_cell_value(c.get("global_rank", "—"))
        if rank_str in ("0", "None", ""): rank_str = "—"

        acc_val = c.get('acceptance_rate')
        if acc_val is not None and str(acc_val).strip().upper() not in ("", "N/A", "NONE", "—", "-"):
            try:
                acc_num: Any = _safe_float(acc_val) / 100.0
            except (ValueError, TypeError):
                acc_num = "—"
        else:
            acc_num = "—"

        top_val = c.get('contest_top_pct')
        if top_val is not None and str(top_val).strip().upper() not in ("", "N/A", "NONE", "—", "-"):
            try:
                top_num = _safe_float(top_val) / 100.0
            except (ValueError, TypeError):
                top_num = "—"
        else:
            top_num = "—"

        att_raw = c.get("contests_attended")
        att_val: Any = _safe_int(att_raw) if (att_raw is not None and str(att_raw).strip().upper() not in ("", "N/A", "NONE", "—", "-")) else "—"

        row_vals = [
            i + 1,
            clean_cell_value(c.get("name")) or "—",
            clean_cell_value(c.get("reg_no")) or "—",
            clean_cell_value(c.get("roll_no")) or "—",
            clean_cell_value(c.get("dept_code")) or "—",
            clean_cell_value(c.get("degree")) or "—",
            clean_cell_value(c.get("batch")) or "—",
            clean_cell_value(c.get("section")) or "—",
            clean_cell_value(c.get("twelfth_cutoff")) or "—",
            clean_cell_value(c.get("primary_language")) or "—",
            tot,
            _safe_int(c.get("easy_solved", 0)),
            _safe_int(c.get("medium_solved", 0)),
            _safe_int(c.get("hard_solved", 0)),
            acc_num,
            _safe_int(c.get("total_submissions", 0)),
            _safe_int(c.get("current_streak", 0)),
            _safe_int(c.get("active_days", 0)),
            rat_num,
            rank_str,
            att_val,
            top_num
        ]

        for col_idx, val in enumerate(row_vals, start=1):
            cell = ws1.cell(row=r_idx, column=col_idx, value=val)
            cell.font = FONT_DATA_BOLD if col_idx in (1, 2, 10) else FONT_DATA
            if col_idx == 2:  # Student Name column: LEFT ALIGNED
                cell.alignment = Alignment(horizontal="left", vertical="center", wrap_text=False)
            else:
                cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=False)
            cell.border = _THIN_BORDER

            if col_idx == 15 and isinstance(val, (int, float)):  # Acceptance %
                cell.number_format = '0.0%'
            elif col_idx == 22 and isinstance(val, (int, float)):  # Top %
                cell.number_format = '0.00%'

            if r_idx % 2 == 1: cell.fill = ALT_ROW_FILL

        ws1.row_dimensions[r_idx].height = 20

    ws1.auto_filter.ref = f"A16:V{16 + tot_cnt}"

    min_widths_sheet1 = {
        "A": 7.5, # Rank / #
        "B": 24,  # Student Name
        "C": 18,  # Register No
        "D": 18,  # Roll No
        "E": 18,  # Department
        "F": 12,  # Degree
        "G": 14,  # Batch
        "H": 12,  # Section
        "I": 12,  # 12th Cutoff
        "J": 14,  # Primary Language
        "K": 14,  # Total Solved
        "L": 10,  # Easy
        "M": 10,  # Medium
        "N": 10,  # Hard
        "O": 16,  # Acceptance %
        "P": 14,  # Submissions
        "Q": 12,  # Current Streak
        "R": 14,  # Active Days
        "S": 16,  # Contest Rating
        "T": 16,  # Global Rank
        "U": 16,  # Contests Attended
        "V": 12   # Top %
    }

    for col in ws1.columns:
        col_letter = get_column_letter(col[0].column)
        max_len = max(len(str(cell.value or '')) for cell in col)
        req_min = min_widths_sheet1.get(col_letter, 12)
        ws1.column_dimensions[col_letter].width = max(req_min, min(35, max_len + 3))

    # Enforce exact Rank column width 7.5
    ws1.column_dimensions["A"].width = 7.5

    # ==========================================
    # SHEET 2: STUDENT OVERVIEW
    # ==========================================
    ws2 = wb.create_sheet(title="Student Overview")
    ws2.sheet_view.showGridLines = True
    ws2.page_setup.orientation = ws2.ORIENTATION_LANDSCAPE
    ws2.page_setup.fitToWidth = 1
    ws2.page_setup.fitToHeight = 0

    apply_master_college_identity(
        ws=ws2,
        report_title="MANAGEMENT REPORT — STUDENT OVERVIEW",
        department="ALL",
        year="ALL",
        session_date=date_str,
        total_roster=tot_cnt,
        cols=14
    )

    headers2 = [
        "Rank", "Student Name", "Register No", "Department", "Batch", "Section", "12th Cutoff", "Language",
        "Total Solved", "Easy", "Medium", "Hard", "Acceptance %", "Contest Rating"
    ]

    for c_idx, h in enumerate(headers2, start=1):
        cell = ws2.cell(row=7, column=c_idx, value=h)
        cell.font = FONT_HEADER; cell.fill = SUB_NAVY_FILL; cell.alignment = ALIGN_CENTER; cell.border = _THIN_BORDER

    ws2.row_dimensions[7].height = 24

    for i, c in enumerate(candidates):
        r_idx = 8 + i
        acc_val = c.get('acceptance_rate')
        if acc_val is not None and str(acc_val).strip().upper() not in ("", "N/A", "NONE", "—", "-"):
            try:
                acc_num2: Any = _safe_float(acc_val) / 100.0
            except (ValueError, TypeError):
                acc_num2 = "—"
        else:
            acc_num2 = "—"

        rat2_raw = _safe_float(c.get("contest_rating"), 0.0)
        rat2_val: Any = rat2_raw if rat2_raw > 0 else "—"

        row_vals = [
            i + 1,
            clean_cell_value(c.get("name")) or "—",
            clean_cell_value(c.get("reg_no")) or "—",
            clean_cell_value(c.get("dept_code")) or "—",
            clean_cell_value(c.get("batch")) or "—",
            clean_cell_value(c.get("section")) or "—",
            clean_cell_value(c.get("twelfth_cutoff")) or "—",
            clean_cell_value(c.get("primary_language")) or "—",
            _safe_int(c.get("total_solved", 0)),
            _safe_int(c.get("easy_solved", 0)),
            _safe_int(c.get("medium_solved", 0)),
            _safe_int(c.get("hard_solved", 0)),
            acc_num2,
            rat2_val
        ]
        for col_idx, val in enumerate(row_vals, start=1):
            cell = ws2.cell(row=r_idx, column=col_idx, value=val)
            cell.font = FONT_DATA_BOLD if col_idx in (1, 2, 8) else FONT_DATA
            if col_idx == 2:
                cell.alignment = Alignment(horizontal="left", vertical="center", wrap_text=False)
            else:
                cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=False)
            cell.border = _THIN_BORDER
            if col_idx == 13 and isinstance(val, (int, float)):
                cell.number_format = '0.0%'
            if r_idx % 2 == 1: cell.fill = ALT_ROW_FILL
        ws2.row_dimensions[r_idx].height = 20

    ws2.auto_filter.ref = f"A7:N{7 + tot_cnt}"
    ws2.freeze_panes = "A8"
    for col in ws2.columns:
        col_letter = get_column_letter(col[0].column)
        max_len = max(len(str(cell.value or '')) for cell in col)
        ws2.column_dimensions[col_letter].width = max(12, min(30, max_len + 3))

    # Enforce exact Rank column width 7.5
    ws2.column_dimensions["A"].width = 7.5

    # ==========================================
    # SHEET 3: DIFFICULTY ANALYSIS
    # ==========================================
    ws3 = wb.create_sheet(title="Difficulty Analysis")
    ws3.sheet_view.showGridLines = True

    apply_master_college_identity(
        ws=ws3,
        report_title="MANAGEMENT REPORT — DIFFICULTY ANALYSIS",
        department="ALL",
        year="ALL",
        session_date=date_str,
        total_roster=tot_cnt,
        cols=5
    )

    headers3 = ["Difficulty Level", "Total Solved", "Percentage (%)", "Avg Solved / Student", "Target Benchmark"]
    for c_idx, h in enumerate(headers3, start=1):
        cell = ws3.cell(row=7, column=c_idx, value=h)
        cell.font = FONT_HEADER; cell.fill = SUB_NAVY_FILL; cell.alignment = ALIGN_CENTER; cell.border = _THIN_BORDER

    tot_all = tot_easy + tot_med + tot_hrd
    diff_rows = [
        ("Easy", tot_easy, (tot_easy / tot_all) if tot_all > 0 else 0.0, round(tot_easy / tot_cnt, 1) if tot_cnt > 0 else 0.0, "150+"),
        ("Medium", tot_med, (tot_med / tot_all) if tot_all > 0 else 0.0, round(tot_med / tot_cnt, 1) if tot_cnt > 0 else 0.0, "100+"),
        ("Hard", tot_hrd, (tot_hrd / tot_all) if tot_all > 0 else 0.0, round(tot_hrd / tot_cnt, 1) if tot_cnt > 0 else 0.0, "20+"),
        ("Total Solved", tot_all, 1.0 if tot_all > 0 else 0.0, round(tot_all / tot_cnt, 1) if tot_cnt > 0 else 0.0, "270+")
    ]

    for r_i, r_data in enumerate(diff_rows, start=8):
        for c_i, val in enumerate(r_data, start=1):
            cell = ws3.cell(row=r_i, column=c_i, value=val)
            cell.font = FONT_DATA_BOLD if r_i == 11 or c_i == 1 else FONT_DATA
            cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=False)
            cell.border = _THIN_BORDER
            if c_i == 3:
                cell.number_format = '0.0%'
            if r_i == 11: cell.fill = GRAY_META_FILL

    chart3 = PieChart()
    chart3.title = "Problem Difficulty Proportions"
    chart3.style = 10
    labels3 = Reference(ws3, min_col=1, min_row=8, max_row=10)
    data3 = Reference(ws3, min_col=2, min_row=7, max_row=10)
    chart3.add_data(data3, titles_from_data=True)
    chart3.set_categories(labels3)
    chart3.width = 12; chart3.height = 8
    ws3.add_chart(chart3, "G7")

    for col in ws3.columns:
        col_letter = get_column_letter(col[0].column)
        max_len = max(len(str(cell.value or '')) for cell in col)
        ws3.column_dimensions[col_letter].width = max(14, min(30, max_len + 3))

    # ==========================================
    # SHEET 4: DEPARTMENT ANALYSIS
    # ==========================================
    ws4 = wb.create_sheet(title="Department Analysis")
    ws4.sheet_view.showGridLines = True

    apply_master_college_identity(
        ws=ws4,
        report_title="MANAGEMENT REPORT — DEPARTMENT ANALYSIS",
        department="ALL",
        year="ALL",
        session_date=date_str,
        total_roster=tot_cnt,
        cols=5
    )

    dept_map = {}
    for c in candidates:
        d = clean_cell_value(c.get("dept_code")) or "—"
        if d not in dept_map:
            dept_map[d] = []
        dept_map[d].append(c)

    headers4 = ["Department", "Students", "Total Solved", "Avg Solved", "Avg Rating"]
    for c_idx, h in enumerate(headers4, start=1):
        cell = ws4.cell(row=7, column=c_idx, value=h)
        cell.font = FONT_HEADER; cell.fill = SUB_NAVY_FILL; cell.alignment = ALIGN_CENTER; cell.border = _THIN_BORDER

    r_curr = 8
    for dept_code, d_cands in dept_map.items():
        cnt = len(d_cands)
        t_solv = sum(_safe_int(x.get("total_solved", 0)) for x in d_cands)
        a_solv = round(t_solv / cnt, 1) if cnt > 0 else 0
        d_rat_vals = [_safe_float(x.get("contest_rating"), -1.0) for x in d_cands if x.get("contest_rating") is not None and _safe_float(x.get("contest_rating"), 0.0) > 0]
        a_rat: Any = round(sum(d_rat_vals) / len(d_rat_vals), 1) if d_rat_vals else "—"

        row_vals = [dept_code, cnt, t_solv, a_solv, a_rat]
        for c_i, val in enumerate(row_vals, start=1):
            cell = ws4.cell(row=r_curr, column=c_i, value=val)
            cell.font = FONT_DATA_BOLD if c_i in (1, 2, 4) else FONT_DATA
            cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=False)
            cell.border = _THIN_BORDER
            if r_curr % 2 == 1: cell.fill = ALT_ROW_FILL
        ws4.row_dimensions[r_curr].height = 20
        r_curr += 1

    chart4 = BarChart()
    chart4.type = "bar"
    chart4.title = "Average Solved Count by Department"
    chart4.x_axis.title = "Department"
    chart4.y_axis.title = "Avg Solved"
    data4 = Reference(ws4, min_col=4, min_row=7, max_row=max(8, r_curr-1))
    cats4 = Reference(ws4, min_col=1, min_row=8, max_row=max(8, r_curr-1))
    chart4.add_data(data4, titles_from_data=True)
    chart4.set_categories(cats4)
    chart4.width = 12; chart4.height = 8
    ws4.add_chart(chart4, "G7")

    for col in ws4.columns:
        col_letter = get_column_letter(col[0].column)
        max_len = max(len(str(cell.value or '')) for cell in col)
        ws4.column_dimensions[col_letter].width = max(14, min(30, max_len + 3))

    # Global Font pass
    for ws_item in wb.worksheets:
        for row in ws_item.iter_rows():
            for cell in row:
                if cell.value is not None:
                    curr_font = cell.font
                    cell.font = Font(
                        name="Times New Roman",
                        size=curr_font.size if curr_font and curr_font.size else 9.5,
                        bold=curr_font.bold if curr_font else False,
                        italic=curr_font.italic if curr_font else False,
                        color=curr_font.color if curr_font else None
                    )

    output = io.BytesIO()
    wb.save(output)
    output.seek(0)
    return output.getvalue()

@router.post("/export-excel")
def export_candidates_excel_post(payload: ExportExcelPayload):
    """
    Generates professional multi-section Excel workbook matching Management Report standard.
    """
    excel_bytes = generate_hr_candidate_finder_excel(
        candidates=payload.candidates or [],
        filters_desc=payload.filters_desc or "Default Filters"
    )
    filename = f"NANDHA_Management_Report_{now_ist().strftime('%Y%m%d_%H%M%S')}.xlsx"
    headers = {"Content-Disposition": f"attachment; filename={filename}"}
    return StreamingResponse(
        io.BytesIO(excel_bytes),
        headers=headers,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )

@router.get("/export-excel")
def export_candidates_excel_get(
    request: Request,
    department: Optional[str] = Query("all"),
    year_level: Optional[str] = Query("all"),
    batch: Optional[str] = Query("all"),
    section: Optional[str] = Query("all"),
    accommodation: Optional[str] = Query("all"),
    min_twelfth_cutoff: Optional[float] = Query(0.0),
    primary_language: Optional[str] = Query("all"),
    min_total: Optional[int] = Query(0),
    min_medium: Optional[int] = Query(0),
    min_hard: Optional[int] = Query(0),
    min_rating: Optional[int] = Query(0),
    min_acceptance: Optional[float] = Query(0.0),
    placement_readiness: Optional[str] = Query("all"),
    risk_level: Optional[str] = Query("all"),
    profile_class: Optional[str] = Query("all"),
    search: Optional[str] = Query(""),
    db: Session = Depends(get_db)
):
    """
    GET endpoint for direct download of the professional Management Excel Report using active URL filters.
    """
    search_res = search_candidates(
        request=request,
        department=department,
        year_level=year_level,
        batch=batch,
        section=section,
        accommodation=accommodation,
        min_twelfth_cutoff=min_twelfth_cutoff,
        primary_language=primary_language,
        min_total=min_total,
        min_medium=min_medium,
        min_hard=min_hard,
        min_rating=min_rating,
        min_acceptance=min_acceptance,
        placement_readiness=placement_readiness,
        risk_level=risk_level,
        profile_class=profile_class,
        search=search,
        top_n=10000,
        db=db
    )
    candidates = search_res.get("candidates", [])
    filters_desc = f"Department = {department} | Language = {primary_language} | Year = {year_level}"
    excel_bytes = generate_hr_candidate_finder_excel(candidates=candidates, filters_desc=filters_desc)
    filename = f"NANDHA_Management_Report_{now_ist().strftime('%Y%m%d_%H%M%S')}.xlsx"
    headers = {"Content-Disposition": f"attachment; filename={filename}"}
    return StreamingResponse(
        io.BytesIO(excel_bytes),
        headers=headers,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )
