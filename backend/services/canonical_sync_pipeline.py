"""
canonical_sync_pipeline.py — Single Canonical Dataset Pipeline for LeetCode Sync.

True Real-Time Per-Student Streaming Pipeline:
1. Bounded concurrency (Semaphore(8)) with asynchronous per-student lifecycle.
2. Immediate DB persistence per student upon fetch completion.
3. Immediate WebSocket broadcast of `sync_progress` event for every finished student.
4. Increments processed strictly when reaching a terminal state.
5. In-memory tracking of recent completed students for real-time UI feed.
"""

import asyncio
import datetime
import httpx
from typing import List, Dict, Any, Optional, Set, cast
import sqlalchemy
import sqlalchemy.exc
from sqlalchemy.orm import Session

from backend.database import SessionLocal
from backend.models import (
    Student,
    LeetCodeProfile,
    LeetCodeProblemStats,
    LeetCodeContest,
    LeetCodeContestRatingHistory,
    LeetCodeBadge,
    LeetCodeLanguageStats,
    LeetCodeTopicStats,
    LeetCodeActivity,
    LeetCodeProfileStats,
    LeetCodeSubmission,
    StudentStatSnapshot,
)
from backend.leetcode_fetcher import (
    extract_leetcode_username,
    fetch_profile_and_stats,
    fetch_contest_data,
    fetch_recent_submissions,
)
from backend.ranking import update_all_rankings_and_badges
from backend.cache import cache
from backend.logger import logger
from backend.services.merge_logic import _merge_phase_a, _merge_phase_b


async def _sync_single_student_canonical(
    student: Student,
    client: httpx.AsyncClient,
    sem: asyncio.Semaphore,
    lock: asyncio.Lock,
    job_id: str,
    progress_callback: Optional[Any],
    run_optional_phases: bool = False,
    sync_mode: str = "FULL_ADMIN_SYNC",
    pre_fetched_a: Optional[Dict[str, Any]] = None,
    pre_fetched_b: Optional[Dict[str, Any]] = None,
    db_session: Optional[Session] = None,
    defer_commit: bool = False
):
    import sqlalchemy.exc
    import random
    max_retries = 3
    current_session = db_session
    for attempt in range(1, max_retries + 1):
        try:
            return await _sync_single_student_canonical_impl(
                student, client, sem, lock, job_id, progress_callback, run_optional_phases, sync_mode, pre_fetched_a, pre_fetched_b, current_session, defer_commit
            )
        except (sqlalchemy.exc.OperationalError, sqlalchemy.exc.PendingRollbackError, sqlalchemy.exc.DBAPIError) as db_err:
            logger.warning(
                f"[SYNC] Transient DB error for student '{student.username or student.name}' "
                f"(Attempt {attempt}/{max_retries}): {type(db_err).__name__}: {db_err}"
            )
            if current_session and current_session is not db_session:
                try:
                    current_session.close()
                except Exception:
                    pass
            current_session = None
            if attempt == max_retries:
                logger.error(f"[SYNC] Max retries exhausted for '{student.username or student.name}'. Marking as failed.")
                raise
            # Exponential backoff with jitter — fresh session will be acquired on next attempt
            backoff = (0.5 * attempt) + random.uniform(0.0, 0.5)
            await asyncio.sleep(backoff)

async def _sync_single_student_canonical_impl(
    student: Student,
    client: httpx.AsyncClient,
    sem: asyncio.Semaphore,
    lock: asyncio.Lock,
    job_id: str,
    progress_callback: Optional[Any],
    run_optional_phases: bool = False,
    sync_mode: str = "FULL_ADMIN_SYNC",
    pre_fetched_a: Optional[Dict[str, Any]] = None,
    pre_fetched_b: Optional[Dict[str, Any]] = None,
    db_session: Optional[Session] = None,
    defer_commit: bool = False
):
    async with sem:
        now_dt = datetime.datetime.now(datetime.timezone.utc)
        streak_count = 0
        total_active_days = 0

        # PHASE 1: NETWORK ONLY — No DB session open during HTTP calls 
        c_username, c_url, u_status = extract_leetcode_username(str(student.username or student.leetcode_url or ""))

        status_code = "PENDING_USERNAME"
        sync_status_str = "pending"
        error_msg = None
        phase_a_res: Optional[Dict[str, Any]] = None
        phase_b_res: Optional[Dict[str, Any]] = None
        phase_e_res: Optional[Dict[str, Any]] = None

        if u_status == "OK" and c_username:
            if pre_fetched_a is not None or pre_fetched_b is not None:
                phase_a_res = pre_fetched_a
                phase_b_res = pre_fetched_b
                
                if sync_mode == "LIVE_MONITOR":
                    status_code = "SUCCESS"
                else:
                    if phase_a_res:
                        phase_a_status = phase_a_res.get("status")
                        if phase_a_status == "not_found":
                            status_code = "PROFILE_NOT_FOUND"
                        elif phase_a_status == "identity_mismatch":
                            status_code = "IDENTITY_MISMATCH"
                            error_msg = phase_a_res.get("detail")
                        elif phase_a_status == "timeout":
                            status_code = "TIMEOUT"
                            error_msg = "LeetCode upstream timeout"
                        elif phase_a_status == "ok" and phase_a_res.get("data"):
                            status_code = "SUCCESS"
                        else:
                            status_code = "FETCH_FAILED"
                            error_msg = phase_a_res.get("detail", "Fetch failed during Phase A")
                    else:
                        status_code = "FETCH_FAILED"
                        error_msg = "No batched data available"
            else:
                # Fallback to single fetch if not pre_fetched
                if sync_mode == "LIVE_MONITOR":
                    phase_b_res = await fetch_contest_data(c_username, client)
                    status_code = "SUCCESS"
                else:
                    primary_id = str(student.primary_leetcode_id or c_username or "")
                    secondary_id = str(student.secondary_leetcode_id or "") if student.secondary_leetcode_id else None

                    tasks = [
                        fetch_profile_and_stats(primary_id, client),
                        fetch_contest_data(primary_id, client),
                        fetch_recent_submissions(primary_id, client, limit=20)
                    ]
                    
                    if secondary_id and secondary_id.strip():
                        tasks.extend([
                            fetch_profile_and_stats(secondary_id, client),
                            fetch_contest_data(secondary_id, client),
                            fetch_recent_submissions(secondary_id, client, limit=20)
                        ])
                        
                    results_raw = await asyncio.gather(*tasks, return_exceptions=True)
                    results: List[Dict[str, Any]] = []
                    for r in results_raw:
                        if isinstance(r, dict):
                            results.append(r)
                        elif isinstance(r, BaseException):
                            results.append({"status": "error", "detail": str(r)})
                        else:
                            results.append({"status": "error", "detail": "Unknown fetch result"})
                            
                    if not secondary_id or not secondary_id.strip():
                        phase_a_res, phase_b_res, phase_e_res = results[0], results[1], results[2]
                    else:
                        p1_a, p1_b, p1_e = results[0], results[1], results[2]
                        p2_a, p2_b, p2_e = results[3], results[4], results[5]
                        phase_a_res = _merge_phase_a(p1_a, p2_a)
                        phase_b_res = _merge_phase_b(p1_b, p2_b)
                        phase_e_res = p1_e
    
                    phase_a_status = phase_a_res.get("status") if isinstance(phase_a_res, dict) else "error"
    
                    if phase_a_status == "not_found":
                        status_code = "PROFILE_NOT_FOUND"
                    elif phase_a_status == "identity_mismatch":
                        status_code = "IDENTITY_MISMATCH"
                        error_msg = phase_a_res.get("detail") if isinstance(phase_a_res, dict) else None
                    elif phase_a_status == "timeout":
                        status_code = "TIMEOUT"
                        error_msg = "LeetCode upstream timeout"
                    elif phase_a_status == "ok" and isinstance(phase_a_res, dict) and phase_a_res.get("data"):
                        status_code = "SUCCESS"
                    else:
                        status_code = "FETCH_FAILED"
                        error_msg = phase_a_res.get("detail", "Fetch failed during Phase A") if isinstance(phase_a_res, dict) else "Fetch failed during Phase A"

        # PHASE 2: DATABASE — Short-lived session, NO network calls inside 
        async with lock:
            is_custom_session = bool(db_session and getattr(db_session, "is_active", True))
            db_student: Session = db_session if (is_custom_session and db_session is not None) else SessionLocal()
            assert db_student is not None
            try:
                st = db_student.query(Student).filter(Student.id == student.id).first()
                if not st:
                    if not is_custom_session:
                        db_student.close()
                    return

                # Preserve c_username from already-extracted value
                effective_username = c_username
    
                lc_prof = db_student.query(LeetCodeProfile).filter(LeetCodeProfile.student_id == st.id).first()
                if not lc_prof:
                    lc_prof = LeetCodeProfile(student_id=st.id)
                    db_student.add(lc_prof)
    
                lc_stats = db_student.query(LeetCodeProblemStats).filter(LeetCodeProblemStats.student_id == st.id).first()
                if not lc_stats:
                    lc_stats = LeetCodeProblemStats(student_id=st.id)
                    db_student.add(lc_stats)
    
                shim_stats = db_student.query(LeetCodeProfileStats).filter(LeetCodeProfileStats.student_id == st.id).first()
                if not shim_stats:
                    shim_stats = LeetCodeProfileStats(student_id=st.id)
                    db_student.add(shim_stats)
    
                setattr(lc_prof, "last_attempted_at", now_dt)
    
                total_solved = None
                easy_solved = None
                medium_solved = None
                hard_solved = None
                contest_rating = None
    
                # Apply network results to DB objects 
                if status_code == "PENDING_USERNAME":
                    setattr(lc_prof, "verification_status", "PENDING_USERNAME")
                    setattr(lc_prof, "sync_state", "PENDING_USERNAME")
                    setattr(lc_prof, "canonical_username", None)
                    setattr(lc_prof, "profile_url", None)
                    setattr(shim_stats, "status", "MISSING LINK")
                    setattr(shim_stats, "sync_status", "pending")
                    sync_status_str = "pending"
                elif status_code == "IDENTITY_MISMATCH":
                    setattr(lc_prof, "verification_status", "IDENTITY_MISMATCH")
                    setattr(lc_prof, "sync_state", "IDENTITY_MISMATCH")
                    setattr(lc_prof, "error_code", "IDENTITY_MISMATCH")
                    setattr(lc_prof, "error_message", str(error_msg) if error_msg else "")
                    setattr(shim_stats, "status", "IDENTITY_MISMATCH")
                    setattr(shim_stats, "sync_status", "mismatch")
                    setattr(shim_stats, "error_code", "MISMATCH")
                    sync_status_str = "mismatch"
                elif status_code in ("PROFILE_NOT_FOUND",):
                    # Profile does not exist (404) on LeetCode: Never preserve or fake solved stats!
                    total_solved = None
                    easy_solved = None
                    medium_solved = None
                    hard_solved = None
                    contest_rating = None
                    setattr(lc_prof, "verification_status", "INVALID_USERNAME")
                    setattr(lc_prof, "sync_state", "INVALID_USERNAME")
                    setattr(lc_prof, "error_code", "404_NOT_FOUND")
                    setattr(lc_prof, "error_message", "LeetCode username does not resolve to a public profile (404)")
                    setattr(shim_stats, "status", "INVALID_USERNAME")
                    setattr(shim_stats, "sync_status", "invalid_profile")
                    setattr(shim_stats, "validation_status", "invalid_profile")
                    setattr(shim_stats, "total_solved", None)
                    setattr(shim_stats, "easy_solved", None)
                    setattr(shim_stats, "medium_solved", None)
                    setattr(shim_stats, "hard_solved", None)
                    setattr(shim_stats, "contest_rating", None)
                    setattr(shim_stats, "contest_global_ranking", None)
                    setattr(shim_stats, "public_profile_ranking", None)
                    setattr(shim_stats, "error_code", "PROFILE_NOT_FOUND")
                    setattr(shim_stats, "error_message", "LeetCode profile not found (404)")
                    lc_stats.total_solved = None
                    lc_stats.easy_solved = None
                    lc_stats.medium_solved = None
                    lc_stats.hard_solved = None
                    status_code = "INVALID_USERNAME"
                    sync_status_str = "invalid_profile"
                    error_msg = "Profile not found (404)"
                elif status_code in ("FETCH_FAILED", "TIMEOUT"):
                    # Preserve last known good data (Data Integrity Axiom)
                    original_status_code = status_code
                    if shim_stats.total_solved is not None and shim_stats.total_solved > 0:
                        status_code = "PRESERVED_SUCCESS"  # Treat as success for pipeline progress (preserved data)
                        sync_status_str = "verified"
                        total_solved = shim_stats.total_solved
                        easy_solved = shim_stats.easy_solved
                        medium_solved = shim_stats.medium_solved
                        hard_solved = shim_stats.hard_solved
                        contest_rating = shim_stats.contest_rating
                        setattr(shim_stats, "status", "verified")
                        setattr(shim_stats, "sync_status", "success")
                        setattr(shim_stats, "validation_status", "verified")
                        setattr(lc_prof, "verification_status", "PROFILE_VERIFIED")
                        setattr(lc_prof, "sync_state", "SYNCED")
                        
                        if original_status_code == "TIMEOUT":
                            logger.warning(f"[TIMEOUT] student={st.id} username={c_username} endpoint=profile — preserving known good data")
                    else:
                        setattr(lc_prof, "sync_state", "TIMEOUT" if status_code == "TIMEOUT" else "FETCH_FAILED")
                        setattr(lc_prof, "error_code", "TIMEOUT" if status_code == "TIMEOUT" else "FETCH_FAILED")
                        setattr(lc_prof, "error_message", str(error_msg) if error_msg else ("LeetCode upstream timeout" if status_code == "TIMEOUT" else "Fetch failed during Phase A"))
                        setattr(shim_stats, "status", "TIMEOUT" if status_code == "TIMEOUT" else "FETCH_FAILED")
                        setattr(shim_stats, "sync_status", "failed")
                        setattr(shim_stats, "error_code", "TIMEOUT" if status_code == "TIMEOUT" else "NETWORK_ERROR")
                        sync_status_str = "failed"
                        if status_code == "TIMEOUT":
                            logger.warning(f"[TIMEOUT] student={st.id} username={c_username} endpoint=profile — no prior data exists")
                elif status_code == "SUCCESS" and phase_a_res and phase_a_res.get("data"):
                    data = phase_a_res["data"]
                    c_user = data.get("canonical_username") or data.get("username") or c_username
                    p_url = data.get("profile_url") or f"https://leetcode.com/u/{c_user}/"
                    setattr(lc_prof, "canonical_username", c_user)
                    setattr(lc_prof, "profile_url", p_url)
                    setattr(lc_prof, "real_name", data.get("real_name"))
                    setattr(lc_prof, "avatar_url", data.get("avatar_url"))
                    setattr(lc_prof, "about_me", data.get("about_me"))
                    setattr(lc_prof, "school", data.get("school"))
                    setattr(lc_prof, "company", data.get("company"))
                    setattr(lc_prof, "country", data.get("country"))
                    setattr(lc_prof, "reputation", data.get("reputation"))
                    setattr(lc_prof, "verification_status", "PROFILE_VERIFIED")
                    setattr(lc_prof, "sync_state", "SYNCED")
                    setattr(lc_prof, "last_verified_at", now_dt)
                    setattr(lc_prof, "last_synced_at", now_dt)
                    setattr(lc_prof, "error_code", None)
                    setattr(lc_prof, "error_message", None)
    
                    setattr(st, "username", c_user)
                    setattr(st, "leetcode_url", p_url)
    
                    total_solved = data.get("total_solved")
                    easy_solved = data.get("easy_solved")
                    medium_solved = data.get("medium_solved")
                    hard_solved = data.get("hard_solved")
    
                    lc_stats.total_solved = total_solved
                    lc_stats.easy_solved = easy_solved
                    lc_stats.medium_solved = medium_solved
                    lc_stats.hard_solved = hard_solved
                    lc_stats.profile_global_ranking = data.get("profile_global_ranking")
                    if data.get("contest_rating") is not None:
                        lc_stats.contest_rating = data.get("contest_rating")
                    if data.get("contest_global_ranking") is not None:
                        lc_stats.contest_global_ranking = data.get("contest_global_ranking")
                    setattr(lc_stats, "fetched_at", now_dt)
    
                    shim_stats.total_solved = total_solved
                    shim_stats.easy_solved = easy_solved
                    shim_stats.medium_solved = medium_solved
                    shim_stats.hard_solved = hard_solved
                    shim_stats.source_total_solved = total_solved
                    if easy_solved is not None and medium_solved is not None and hard_solved is not None:
                        shim_stats.derived_total_solved = int(easy_solved) + int(medium_solved) + int(hard_solved)
                    shim_stats.public_profile_ranking = data.get("profile_global_ranking")
                    if data.get("contest_rating") is not None:
                        shim_stats.contest_rating = data.get("contest_rating")
                    if data.get("contest_global_ranking") is not None:
                        shim_stats.contest_global_ranking = data.get("contest_global_ranking")
                    setattr(shim_stats, "status", "verified")
                    setattr(shim_stats, "sync_status", "success")
                    setattr(shim_stats, "validation_status", "verified")
                    setattr(shim_stats, "last_successful_sync", now_dt)
                    setattr(shim_stats, "last_verified_at", now_dt)

                    if data.get("contest_rating") is not None and float(data.get("contest_rating") or 0) > 0:
                        setattr(st, "contest_rating", data.get("contest_rating"))
                    if data.get("contest_global_ranking") is not None and int(data.get("contest_global_ranking") or 0) > 0:
                        setattr(st, "global_rank", f"#{data.get('contest_global_ranking'):,}")

                    lc_c_rec = db_student.query(LeetCodeContest).filter(LeetCodeContest.student_id == st.id).first()
                    if not lc_c_rec:
                        lc_c_rec = LeetCodeContest(student_id=st.id)
                        db_student.add(lc_c_rec)
                    if data.get("contest_rating") is not None:
                        lc_c_rec.contest_rating = data.get("contest_rating")
                    if data.get("contest_global_ranking") is not None:
                        lc_c_rec.contest_global_ranking = data.get("contest_global_ranking")
    
                    streak_count = data.get("streak")
                    total_active_days = data.get("total_active_days")
                    cal_json = data.get("submission_calendar_json")
    
                    lc_activity = db_student.query(LeetCodeActivity).filter(LeetCodeActivity.student_id == st.id).first()
                    if not lc_activity:
                        lc_activity = LeetCodeActivity(student_id=st.id)
                        db_student.add(lc_activity)
    
                    if streak_count is not None:
                        lc_activity.current_streak = streak_count
                        setattr(lc_activity, "longest_streak", max(int(getattr(lc_activity, "longest_streak") or 0), streak_count))
                        shim_stats.max_streak = streak_count
                    if total_active_days is not None:
                        lc_activity.total_active_days = total_active_days
                        shim_stats.active_days = total_active_days
                    if cal_json:
                        lc_activity.submission_calendar_json = cal_json
                    setattr(lc_activity, "fetched_at", now_dt)
    
                    for b in data.get("badges", []):
                        badge_id = b.get("badge_id")
                        if badge_id:
                            existing_b = db_student.query(LeetCodeBadge).filter(
                                LeetCodeBadge.student_id == st.id, LeetCodeBadge.badge_id == badge_id
                            ).first()
                            if not existing_b:
                                existing_b = LeetCodeBadge(student_id=st.id, badge_id=badge_id)
                                db_student.add(existing_b)
                            existing_b.display_name = b.get("display_name")
                            existing_b.icon_url = b.get("icon_url")
    
                    for lang in data.get("languages", []):
                        l_name = lang.get("language_name")
                        if l_name:
                            existing_l = db_student.query(LeetCodeLanguageStats).filter(
                                LeetCodeLanguageStats.student_id == st.id, LeetCodeLanguageStats.language_name == l_name
                            ).first()
                            if not existing_l:
                                existing_l = LeetCodeLanguageStats(student_id=st.id, language_name=l_name)
                                db_student.add(existing_l)
                            existing_l.problems_solved = lang.get("problems_solved", 0)
                            setattr(existing_l, "fetched_at", now_dt)

                    for skill in data.get("skills", []):
                        t_name = skill.get("topic_name")
                        if t_name:
                            existing_t = db_student.query(LeetCodeTopicStats).filter(
                                LeetCodeTopicStats.student_id == st.id, LeetCodeTopicStats.topic_name == t_name
                            ).first()
                            if not existing_t:
                                existing_t = LeetCodeTopicStats(student_id=st.id, topic_name=t_name)
                                db_student.add(existing_t)
                            existing_t.topic_slug = skill.get("topic_slug", "")
                            existing_t.problems_solved = skill.get("problems_solved", 0)
                            existing_t.topic_tier = skill.get("topic_tier", "intermediate")
                            setattr(existing_t, "fetched_at", now_dt)

                    # Phase E recent submissions
                    if 'phase_e_res' in locals() and phase_e_res and isinstance(phase_e_res, dict) and phase_e_res.get("status") == "ok":
                        subs_raw = phase_e_res.get("data", {}).get("submissions", [])
                        for sub in subs_raw:
                            tslug = sub.get("title_slug")
                            if not tslug:
                                continue
                            raw_ts = sub.get("submission_timestamp")
                            dt_val = datetime.datetime.fromtimestamp(raw_ts) if (raw_ts and isinstance(raw_ts, int) and raw_ts > 0) else now_dt

                            existing_sub = db_student.query(LeetCodeSubmission).filter(
                                LeetCodeSubmission.student_id == st.id,
                                LeetCodeSubmission.title_slug == tslug,
                                LeetCodeSubmission.submission_timestamp == dt_val
                            ).first()
                            if not existing_sub:
                                existing_sub = LeetCodeSubmission(
                                    student_id=st.id,
                                    title_slug=tslug,
                                    title=sub.get("title"),
                                    lang=sub.get("lang"),
                                    status_display=sub.get("status_display") or "Accepted",
                                    runtime_display=sub.get("runtime_display"),
                                    memory_display=sub.get("memory_display"),
                                    submission_timestamp=dt_val
                                )
                                db_student.add(existing_sub)

                    # Phase B contest data (already fetched in network phase)
                    if phase_b_res and phase_b_res.get("status") == "ok" and phase_b_res.get("data"):
                        c_data = phase_b_res["data"]
                        contest_rating = c_data.get("contest_rating")
    
                        lc_contest = db_student.query(LeetCodeContest).filter(LeetCodeContest.student_id == st.id).first()
                        if not lc_contest:
                            lc_contest = LeetCodeContest(student_id=st.id)
                            db_student.add(lc_contest)
    
                        lc_contest.contest_rating = contest_rating
                        lc_contest.contest_global_ranking = c_data.get("contest_global_ranking")
                        lc_contest.attended_count = c_data.get("attended_count")
                        lc_contest.top_percentage = c_data.get("top_percentage")
                        lc_contest.most_recent_contest_name = c_data.get("most_recent_contest_name")
                        lc_contest.most_recent_contest_type = c_data.get("most_recent_contest_type")
                        setattr(lc_contest, "fetched_at", now_dt)
    
                        shim_stats.contest_rating = contest_rating
                        shim_stats.contest_global_ranking = c_data.get("contest_global_ranking")
                        shim_stats.recent_contest_name = c_data.get("most_recent_contest_name")
                        setattr(shim_stats, "contest_last_verified_at", now_dt)
                        setattr(shim_stats, "contest_sync_status", phase_b_res.get("contest_status") or "ok")

                        if contest_rating is not None and float(contest_rating or 0) > 0:
                            setattr(st, "contest_rating", contest_rating)
                        if c_data.get("contest_global_ranking") is not None and int(c_data.get("contest_global_ranking") or 0) > 0:
                            setattr(st, "global_rank", f"#{c_data.get('contest_global_ranking'):,}")

                        # Preload existing contest history rows to avoid N+1 queries across 500+ contests
                        existing_hist_rows = db_student.query(LeetCodeContestRatingHistory).filter(
                            LeetCodeContestRatingHistory.student_id == st.id
                        ).all()
                        hist_by_key = {
                            (h.contest_name, bool(h.attended)): h for h in existing_hist_rows if h.contest_name
                        }
                        hist_by_name = {h.contest_name: h for h in existing_hist_rows if h.contest_name}

                        for hist in c_data.get("history", []):
                            c_name = hist.get("contest_name")
                            if not c_name:
                                continue
                            is_att = bool(hist.get("attended", False))
                            p_solved = hist.get("problems_solved", 0) or 0
                            existing_hist = hist_by_key.get((c_name, is_att)) or hist_by_name.get(c_name)
                            if not existing_hist and not is_att and p_solved <= 0:
                                continue
                            if not existing_hist:
                                existing_hist = LeetCodeContestRatingHistory(
                                    student_id=st.id,
                                    contest_name=c_name,
                                    attended=is_att
                                )
                                db_student.add(existing_hist)
                                hist_by_key[(c_name, is_att)] = existing_hist
                                hist_by_name[c_name] = existing_hist
                            existing_hist.attended = is_att
                            existing_hist.contest_type = hist.get("contest_type")
                            existing_hist.contest_start_time = hist.get("contest_start_time")
                            existing_hist.problems_solved = p_solved
                            existing_hist.total_problems = hist.get("total_problems", 4)
                            existing_hist.finish_time_seconds = hist.get("finish_time_seconds")
                            existing_hist.contest_rank = hist.get("contest_rank")
                            existing_hist.rating_after = hist.get("rating_after")
                    elif phase_b_res and phase_b_res.get("contest_status") == "unrated":
                        setattr(shim_stats, "contest_last_verified_at", now_dt)
                        setattr(shim_stats, "contest_sync_status", "unrated")
                    elif phase_b_res and phase_b_res.get("status") == "timeout":
                        logger.warning(f"[TIMEOUT] student={st.id} username={c_username} endpoint=contest — preserving known good data")

                    # Capture daily or delta StudentStatSnapshot so historical analytics never go stale
                    if shim_stats.total_solved is not None:
                        try:
                            prev_snap = db_student.query(StudentStatSnapshot).filter(
                                StudentStatSnapshot.student_id == st.id
                            ).order_by(StudentStatSnapshot.captured_at.desc()).first()
                            cur_tot = int(shim_stats.total_solved or 0)
                            cur_ez = int(shim_stats.easy_solved or 0)
                            cur_med = int(shim_stats.medium_solved or 0)
                            cur_hd = int(shim_stats.hard_solved or 0)
                            cur_rat = float(shim_stats.contest_rating) if shim_stats.contest_rating is not None else None
                            need_snap = prev_snap is None
                            if prev_snap is not None:
                                prev_dt = prev_snap.captured_at if prev_snap.captured_at.tzinfo else prev_snap.captured_at.replace(tzinfo=datetime.timezone.utc)
                                prev_day = prev_dt.date()
                                if (
                                    prev_day < now_dt.date()
                                    or int(prev_snap.total_solved or 0) != cur_tot
                                    or (cur_rat is not None and prev_snap.contest_rating != cur_rat)
                                ):
                                    need_snap = True
                            if need_snap:
                                p_tot = int(prev_snap.total_solved or 0) if prev_snap else 0
                                p_ez = int(prev_snap.easy_solved or 0) if prev_snap else 0
                                p_med = int(prev_snap.medium_solved or 0) if prev_snap else 0
                                p_hd = int(prev_snap.hard_solved or 0) if prev_snap else 0
                                p_rat = float(prev_snap.contest_rating) if (prev_snap and prev_snap.contest_rating is not None) else None
                                snap_row = StudentStatSnapshot(
                                    student_id=st.id,
                                    total_solved=cur_tot,
                                    easy_solved=cur_ez,
                                    medium_solved=cur_med,
                                    hard_solved=cur_hd,
                                    contest_rating=cur_rat,
                                    global_rank=shim_stats.contest_global_ranking,
                                    contest_global_ranking=shim_stats.contest_global_ranking,
                                    delta_total=max(0, cur_tot - p_tot) if prev_snap else 0,
                                    delta_easy=max(0, cur_ez - p_ez) if prev_snap else 0,
                                    delta_medium=max(0, cur_med - p_med) if prev_snap else 0,
                                    delta_hard=max(0, cur_hd - p_hd) if prev_snap else 0,
                                    delta_rating=round(cur_rat - p_rat, 1) if (cur_rat is not None and p_rat is not None) else 0.0,
                                    captured_at=now_dt,
                                    sync_run_id=job_id,
                                    source="canonical_sync",
                                    is_verified=True,
                                )
                                db_student.add(snap_row)
                        except Exception as snap_err:
                            logger.warning(f"[CANONICAL_PIPELINE] Snapshot capture skipped for {st.id}: {snap_err}")

                    sync_status_str = "success"
    
                st_any = cast(Any, st)
                st_any.version = int(st_any.version or 0) + 1
                if not defer_commit:
                    try:
                        db_student.commit()
                        try:
                            from backend.cache import cache
                            cache.clear()
                        except Exception:
                            pass
                    except sqlalchemy.exc.IntegrityError as e:
                        db_student.rollback()
                        logger.error(f"[CANONICAL_PIPELINE] IntegrityError for student {st.id} ({st.name}): {e}")
                        status_code = "error"
                        error_msg = "Database integrity error (duplicate username?)"
                        sync_status_str = "error"
    
                # Record completion in LiveSyncTracker and broadcast progress event immediately
                from backend.services.live_sync_service import broadcast_sync_event, sync_tracker
    
                if progress_callback and hasattr(progress_callback, "record_student_completion"):
                    progress_callback.record_student_completion(
                        student_name=st.name,
                        username=st.username or c_username,
                        status=status_code,
                        total_solved=total_solved,
                        contest_rating=contest_rating,
                        reg_no=st.reg_no,
                        error_msg=error_msg,
                        student_id=st.id
                    )
    
                payload = {
                    "type": "sync_progress",
                    "job_id": job_id,
                    "processed": sync_tracker.students_processed,
                    "total": sync_tracker.total_students,
                    "successful": sync_tracker.successful,
                    "failed": sync_tracker.failed,
                    "pending": sync_tracker.pending_usernames,
                    "invalid": sync_tracker.invalid,
                    "unknown": sync_tracker.unknown,
                    "current_student": st.name,
                    "current_username": st.username or c_username or "",
                    "current_status": status_code,
                    "progress_percent": sync_tracker.progress_percentage,
                    "recent_completed": sync_tracker.recent_completed,
                    "student_update": {
                        "id": st.id,
                        "reg_no": st.reg_no,
                        "name": st.name,
                        "username": st.username,
                        "version": st.version,
                        "total_solved": total_solved,
                        "easy_solved": easy_solved,
                        "medium_solved": medium_solved,
                        "hard_solved": hard_solved,
                        "contest_rating": contest_rating,
                        "streak_count": streak_count if 'streak_count' in locals() and streak_count is not None else 0,
                        "total_active_days": total_active_days if 'total_active_days' in locals() and total_active_days is not None else 0,
                        "status": status_code,
                        "sync_status": sync_status_str
                    },
                    "timestamp": datetime.datetime.now(datetime.timezone.utc).isoformat()
                }
                # Always broadcast sync_progress event for true live per-student streaming
                await broadcast_sync_event(payload)
                return payload

            except sqlalchemy.exc.OperationalError:
                db_student.rollback()
                raise
            except sqlalchemy.exc.PendingRollbackError:
                db_student.rollback()
                raise
            except sqlalchemy.exc.TimeoutError:
                db_student.rollback()
                raise
            except Exception as st_err:
                logger.error(f"[CANONICAL_PIPELINE] Error syncing student {student.id} ({student.name}): {st_err}", exc_info=True)
                async with lock:
                    from backend.services.live_sync_service import broadcast_sync_event, sync_tracker
                    if progress_callback and hasattr(progress_callback, "record_student_completion"):
                        progress_callback.record_student_completion(
                            student_name=student.name,
                            username=student.username,
                            status="FETCH_FAILED",
                            total_solved=None,
                            contest_rating=None,
                            reg_no=student.reg_no,
                            error_msg=str(st_err),
                            student_id=student.id
                        )
                    payload = {
                        "type": "sync_progress",
                        "job_id": job_id,
                        "processed": sync_tracker.students_processed,
                        "total": sync_tracker.total_students,
                        "successful": sync_tracker.successful,
                        "failed": sync_tracker.failed,
                        "pending": sync_tracker.pending_usernames,
                        "invalid": sync_tracker.invalid,
                        "unknown": sync_tracker.unknown,
                        "current_student": student.name,
                        "current_username": student.username or "",
                        "current_status": "FETCH_FAILED",
                        "progress_percent": sync_tracker.progress_percentage,
                        "recent_completed": sync_tracker.recent_completed,
                        "student_update": {
                            "id": student.id,
                            "reg_no": student.reg_no,
                            "name": student.name,
                            "username": student.username,
                            "total_solved": None,
                            "status": "FETCH_FAILED",
                            "sync_status": "failed"
                        },
                        "timestamp": datetime.datetime.now(datetime.timezone.utc).isoformat()
                    }
                    await broadcast_sync_event(payload)
                    return payload
            finally:
                if not is_custom_session and db_student:
                    try:
                        db_student.close()
                    except Exception:
                        pass



async def run_full_pipeline(
    job_id: Optional[str] = None,
    student_ids: Optional[List[int]] = None,
    progress_callback: Optional[Any] = None,
    run_optional_phases: bool = True,
    sync_mode: str = "FULL_ADMIN_SYNC"
) -> Dict[str, Any]:
    """
    Executes the full canonical sync pipeline for all active students with true real-time streaming progress.
    """
    start_time = datetime.datetime.now(datetime.timezone.utc)
    try:
        db = SessionLocal()
        try:
            query = db.query(Student).filter((Student.is_active == True) | (Student.is_active.is_(None)))
            if student_ids:
                query = query.filter(Student.id.in_(student_ids))
            
            # For BACKGROUND_SYNC, we can filter for stale students. For now, fetch all active and we'll process them.
            student_records = query.with_entities(Student.id, Student.name, Student.username, Student.leetcode_url, Student.reg_no).all()
            
            # Deduplicate student records (could be duplicated if student_ids has duplicates)
            unique_records = {}
            for r in student_records:
                unique_records[r.id] = r
                
            student_records_deduped = list(unique_records.values())

            final_students = student_records_deduped
            
            class DummyStudent:
                def __init__(self, id, name, username, leetcode_url, reg_no):
                    self.id = id
                    self.name = name
                    self.username = username
                    self.leetcode_url = leetcode_url
                    self.reg_no = reg_no

            students = [DummyStudent(*r) for r in final_students]
            
        finally:
            db.close()

        total_students = len(students)
        effective_job_id = job_id or f"SYNC-{int(start_time.timestamp())}"
        duplicates_skipped = len(student_records) - total_students
        
        logger.info(f"[CANONICAL_PIPELINE] Starting {sync_mode} (Job: {effective_job_id})")
        logger.info(f"[CANONICAL_PIPELINE] Total active records: {len(student_records)} | Unique students: {total_students} | Duplicates skipped: {duplicates_skipped}")

        if progress_callback is None:
            from backend.services.live_sync_service import sync_tracker
            progress_callback = sync_tracker

        if hasattr(progress_callback, "start"):
            progress_callback.start(effective_job_id, total_students)
            if students and hasattr(progress_callback, "set_current"):
                progress_callback.set_current(students[0].name, students[0].username)

        # Broadcast initial sync_progress event immediately so UI updates at t=0s
        from backend.services.live_sync_service import broadcast_sync_event
        await broadcast_sync_event({
            "type": "sync_progress",
            "job_id": effective_job_id,
            "processed": 0,
            "total": total_students,
            "successful": 0,
            "failed": 0,
            "pending": 0,
            "current_student": students[0].name if students else "Initializing...",
            "current_username": students[0].username if students else "",
            "progress_percent": 0.0,
            "is_running": True,
            "timestamp": datetime.datetime.now(datetime.timezone.utc).isoformat()
        })

        from backend.config import settings

        # Sub-second GraphQL batch size per request: 10 students (lightning speed, 0.5s response time)
        batch_size = 10
        chunks = [students[i:i + batch_size] for i in range(0, len(students), batch_size)]
        
        # Smooth worker pool (10 parallel workers to avoid LeetCode 429 rate limiting)
        max_parallel_workers = 10
        batch_sem = asyncio.Semaphore(max_parallel_workers)
        
        timeout_cfg = httpx.Timeout(
            connect=getattr(settings, "LEETCODE_CONNECT_TIMEOUT", 10.0), 
            read=getattr(settings, "LEETCODE_READ_TIMEOUT", 20.0), 
            write=getattr(settings, "LEETCODE_CONNECT_TIMEOUT", 10.0), 
            pool=getattr(settings, "LEETCODE_CONNECT_TIMEOUT", 10.0)
        )
        limits_cfg = httpx.Limits(
            max_keepalive_connections=max_parallel_workers * 2,
            max_connections=max_parallel_workers * 4
        )

        sem = asyncio.Semaphore(getattr(settings, "LEETCODE_MAX_CONCURRENCY", 100))
        lock = asyncio.Lock()

        async with httpx.AsyncClient(timeout=timeout_cfg, limits=limits_cfg, follow_redirects=True, http2=False) as client:
            from backend.leetcode_fetcher import fetch_profile_and_stats_batched, fetch_contest_data_batched

            async def _process_student_chunk(chunk: List[Any]):
                async with batch_sem:
                    # ── Profile-stats staleness gate ────────────────────────────────────────
                    # For targeted / manual / filtered syncs (student_ids specified), ALWAYS fetch
                    # fresh live data from LeetCode GraphQL.
                    # For background full syncs, cache profile stats for 1 hour to optimize throughput.
                    is_explicit_targeted = bool(student_ids) or sync_mode in ("RECOVERY_SYNC", "TARGETED_SYNC", "MANUAL_SYNC", "EXPLICIT_SYNC")
                    PROFILE_FRESH_HOURS = 1
                    cached_profile_a: Dict[str, Any] = {}  # username → synthetic pre_a
                    fresh_student_ids: Set[int] = set()

                    if not is_explicit_targeted:
                        now_dt = datetime.datetime.now(datetime.timezone.utc)
                        _db_stale = SessionLocal()
                        try:
                            student_ids_in_chunk = [s.id for s in chunk]
                            stale_cutoff = start_time - datetime.timedelta(hours=PROFILE_FRESH_HOURS)
                            fresh_stats = _db_stale.query(LeetCodeProfileStats).filter(
                                LeetCodeProfileStats.student_id.in_(student_ids_in_chunk),
                                LeetCodeProfileStats.last_updated >= stale_cutoff,
                                LeetCodeProfileStats.total_solved.isnot(None),
                                LeetCodeProfileStats.sync_status == "success"
                            ).all()
                            fresh_student_ids: set[int] = {int(cast(Any, fs).student_id) for fs in fresh_stats}
                            for fs in fresh_stats:
                                uname_raw = next(
                                    (s.username or s.leetcode_url for s in chunk if s.id == fs.student_id),
                                    None
                                )
                                if not uname_raw:
                                    continue
                                uname, _, u_ok = extract_leetcode_username(str(uname_raw))
                                if u_ok != "OK" or not uname:
                                    continue
                                setattr(fs, "last_verified_at", now_dt)
                                setattr(fs, "last_successful_sync", now_dt)
                                cached_profile_a[uname] = {
                                    "status": "ok",
                                    "source": "db_cache",
                                    "data": {
                                        "username": uname,
                                        "total_solved": fs.total_solved,
                                        "easy_solved": fs.easy_solved,
                                        "medium_solved": fs.medium_solved,
                                        "hard_solved": fs.hard_solved,
                                        "profile_global_ranking": fs.public_profile_ranking,
                                        "contest_rating": fs.contest_rating,
                                        "contest_global_ranking": fs.contest_global_ranking,
                                    }
                                }
                            _db_stale.commit()
                        except Exception as _stale_err:
                            logger.warning(f"[CANONICAL_PIPELINE] Staleness check failed (will refetch all): {_stale_err}")
                            fresh_student_ids = set()
                        finally:
                            _db_stale.close()

                    # Build the usernames that actually need a live Phase-A fetch
                    valid_usernames = []
                    for s in chunk:
                        uname, _, u_status = extract_leetcode_username(s.username or s.leetcode_url)
                        if u_status == "OK" and uname:
                            if s.id not in fresh_student_ids:
                                valid_usernames.append(uname)

                    # Always fetch ALL valid usernames for Phase B (contest data must be fresh)
                    all_valid_usernames = []
                    for s in chunk:
                        uname, _, u_status = extract_leetcode_username(s.username or s.leetcode_url)
                        if u_status == "OK" and uname:
                            all_valid_usernames.append(uname)

                    if valid_usernames or all_valid_usernames:
                        fresh_count = len(all_valid_usernames) - len(valid_usernames)
                        if fresh_count > 0:
                            logger.info(
                                f"[CANONICAL_PIPELINE] Profile cache HIT: {fresh_count} student(s) skip Phase-A "
                                f"(fetched within {PROFILE_FRESH_HOURS}h). Stale/new: {len(valid_usernames)}."
                            )

                    batched_a: Dict[str, Any] = {}
                    batched_b: Dict[str, Any] = {}

                    if sync_mode == "LIVE_MONITOR":
                        if all_valid_usernames:
                            # In live monitor mode, profile existence can be inferred from cached profiles
                            prof_statuses = {u: ("ok" if u in cached_profile_a else "unknown") for u in all_valid_usernames}
                            b_res = await fetch_contest_data_batched(all_valid_usernames, client, profile_statuses=prof_statuses)
                            if isinstance(b_res, dict): batched_b = b_res
                    else:
                        if valid_usernames:
                            res_a = await fetch_profile_and_stats_batched(valid_usernames, client)
                            if isinstance(res_a, dict): batched_a = res_a
                        
                        merged_a_lookup = {**cached_profile_a, **batched_a}
                        prof_statuses = {}
                        for u in all_valid_usernames:
                            if u in batched_a:
                                prof_statuses[u] = batched_a[u].get("status", "unknown")
                            elif u in cached_profile_a:
                                prof_statuses[u] = "ok"
                            else:
                                prof_statuses[u] = "unknown"

                        if all_valid_usernames:
                            b_res = await fetch_contest_data_batched(all_valid_usernames, client, profile_statuses=prof_statuses)
                            if isinstance(b_res, dict): batched_b = b_res

                    # Merge cached (DB) Phase-A results with live-fetched ones
                    # Live fetch wins if both exist for same username
                    merged_a = {**cached_profile_a, **batched_a}

                    try:
                        async def _sync_one(s):
                            if progress_callback and hasattr(progress_callback, "set_current"):
                                progress_callback.set_current(s.name, s.username)
                            uname, _, _ = extract_leetcode_username(str(s.username or s.leetcode_url or ""))
                            pre_a = merged_a.get(uname) if uname else None
                            pre_b = batched_b.get(uname) if uname else None

                            return await _sync_single_student_canonical(
                                student=s,
                                client=client,
                                sem=sem,
                                lock=lock,
                                job_id=effective_job_id,
                                progress_callback=progress_callback,
                                run_optional_phases=run_optional_phases,
                                sync_mode=sync_mode,
                                pre_fetched_a=pre_a,
                                pre_fetched_b=pre_b,
                                db_session=None,
                                defer_commit=False
                            )

                        results = await asyncio.gather(*[_sync_one(s) for s in chunk], return_exceptions=True)
                        chunk_payloads = [p for p in results if isinstance(p, dict)]
                        
                        if chunk_payloads:
                            last_payload = chunk_payloads[-1].copy()
                            last_payload["chunk_size"] = len(chunk_payloads)
                            from backend.services.live_sync_service import broadcast_sync_event
                            
                            # Extract all student updates in this chunk
                            student_updates = [p.get("student_update") for p in chunk_payloads if p.get("student_update")]
                            if student_updates:
                                batch_payload = {
                                    "type": "STUDENT_BATCH_UPDATED",
                                    "updates": student_updates,
                                    "timestamp": datetime.datetime.now(datetime.timezone.utc).isoformat() + "Z"
                                }
                                await broadcast_sync_event(batch_payload)
                                
                            # Broadcast sync progress update for UI progress bar
                            await broadcast_sync_event(last_payload)
                    except Exception as e:
                        logger.error(f"[CANONICAL_PIPELINE] Chunk processing exception: {e}")

            # Execute all chunks concurrently across parallel worker pool
            await asyncio.gather(*[_process_student_chunk(chunk) for chunk in chunks])

        # Recalculate institutional multi-level rankings
        logger.info("[CANONICAL_PIPELINE] Recalculating college/department/year rankings post-sync...")
        db_rank = SessionLocal()
        try:
            update_all_rankings_and_badges(db_rank)
        finally:
            db_rank.close()

        # Sync 100% updated data directly to Cloud Firestore & trigger WebSocket update
        try:
            from backend.assets.sync_firestore import sync_database_to_firestore
            sync_database_to_firestore()
        except Exception as _fs_err:
            logger.warning(f"Firestore sync note: {_fs_err}")

        # Clear global caches to ensure instant UI freshness
        cache.clear()

        end_time = datetime.datetime.now(datetime.timezone.utc)
        duration_sec = round((end_time - start_time).total_seconds(), 2)

        from backend.services.live_sync_service import sync_tracker, broadcast_sync_event
        sync_tracker.finish("COMPLETED")

        from backend.time_utils import format_ist
        summary = {
            "job_id": effective_job_id,
            "total_students": total_students,
            "total_eligible": total_students,
            "profile_verified": sync_tracker.successful,
            "full_dataset_synced": sync_tracker.successful,
            "fetched": sync_tracker.successful,
            "updated": sync_tracker.successful,
            "partial_sync": 0,
            "pending_username": sync_tracker.pending_usernames,
            "invalid_username": sync_tracker.invalid,
            "fetch_failed": sync_tracker.failed,
            "failed": sync_tracker.failed,
            "skipped": sync_tracker.pending_usernames + sync_tracker.invalid,
            "duration_seconds": duration_sec,
            "completed_at": end_time.isoformat(),
            "completed_at_ist": format_ist(end_time, "%d %b %Y, %I:%M %p IST")
        }

        # Broadcast SYNC_COMPLETED to all connected WebSocket clients
        await broadcast_sync_event({
            "type": "SYNC_COMPLETED",
            "job_id": effective_job_id,
            "summary": summary
        })

        if progress_callback and hasattr(progress_callback, "finish"):
            progress_callback.finish("COMPLETED")

        logger.info(f"========== LEETCODE SYNC SUMMARY ({effective_job_id}) ==========")
        logger.info(f"Total Unique Students : {total_students}")
        logger.info(f"Successful Syncs      : {sync_tracker.successful}")
        logger.info(f"Timeouts/Failures     : {sync_tracker.failed}")
        logger.info(f"Invalid Usernames     : {sync_tracker.invalid}")
        logger.info(f"Pending Usernames     : {sync_tracker.pending_usernames}")
        logger.info(f"Total Duration        : {duration_sec}s")
        logger.info("================================================================")
        
        return summary

    except Exception as exc:
        logger.error(f"[CANONICAL_PIPELINE] Critical pipeline error: {exc}", exc_info=True)
        if progress_callback and hasattr(progress_callback, "finish"):
            progress_callback.finish("FAILED", str(exc))
        raise
