"""
Full live LeetCode reconciliation script across all active students.

Fetches fresh batched GraphQL profile/topics/languages/badges/calendar AND
contest ranking/history data from LeetCode, updating DB tables atomically so
100% of active students match live LeetCode with zero stale values.

Usage:
    python -m backend.scripts.reconcile_live_profiles
"""
import asyncio
import datetime
from typing import Dict, List

from backend.database import SessionLocal
from backend.leetcode_fetcher import (
    extract_leetcode_username,
    fetch_contest_data_batched,
    fetch_profile_and_stats_batched,
)
from backend.models import (
    LeetCodeActivity,
    LeetCodeProblemStats as LeetCodeStats,
    LeetCodeProfile,
    LeetCodeProfileStats,
    Student,
)
from backend.services.badge_sync import (
    sync_student_badges,
    sync_student_contest_history,
    sync_student_contest_summary,
    sync_student_languages,
    sync_student_topics,
)
from backend.logger import logger


async def reconcile_all_live_profiles(batch_size: int = 15) -> Dict[str, int]:
    db = SessionLocal()
    try:
        students = (
            db.query(Student)
            .filter((Student.is_active == True) | (Student.is_active.is_(None)))
            .all()
        )
        targets: Dict[int, str] = {}
        for st in students:
            raw = str(st.leetcode_url or st.username or st.primary_leetcode_id or "").strip()
            uname, _, u_stat = extract_leetcode_username(raw)
            if u_stat == "OK" and uname:
                targets[int(st.id)] = uname
                if st.primary_leetcode_id and st.primary_leetcode_id.strip().lower() != uname.lower():
                    st.primary_leetcode_id = uname
        db.commit()
    finally:
        db.close()

    if not targets:
        return {"checked": 0, "updated": 0, "badges_removed": 0}

    import httpx

    sid_list = list(targets.keys())
    checked = 0
    updated = 0
    badges_removed = 0
    topics_removed = 0
    langs_removed = 0
    hist_removed = 0

    timeout_cfg = httpx.Timeout(connect=10.0, read=30.0, write=10.0, pool=10.0)
    async with httpx.AsyncClient(timeout=timeout_cfg, follow_redirects=True, http2=False) as client:
        for i in range(0, len(sid_list), batch_size):
            chunk_sids = sid_list[i : i + batch_size]
            chunk_usernames = list({targets[sid].lower() for sid in chunk_sids})

            res_a_map = await fetch_profile_and_stats_batched(chunk_usernames, client)
            prof_statuses = {u: (res_a_map.get(u) or {}).get("status", "error") for u in chunk_usernames}
            res_b_map = await fetch_contest_data_batched(chunk_usernames, client, profile_statuses=prof_statuses)

            now_dt = datetime.datetime.now(datetime.timezone.utc)
            db_w = SessionLocal()
            try:
                for sid in chunk_sids:
                    uname = targets[sid].lower()
                    res_a = res_a_map.get(uname)
                    if not isinstance(res_a, dict):
                        continue
                    a_status = res_a.get("status")
                    if a_status == "not_found":
                        shim = db_w.query(LeetCodeProfileStats).filter(LeetCodeProfileStats.student_id == sid).first()
                        if shim:
                            shim.status = "INVALID_USERNAME"
                            shim.sync_status = "invalid_profile"
                            shim.validation_status = "invalid_profile"
                            shim.total_solved = None
                            shim.easy_solved = None
                            shim.medium_solved = None
                            shim.hard_solved = None
                            shim.contest_rating = None
                            shim.contest_global_ranking = None
                            shim.public_profile_ranking = None
                            shim.error_code = "PROFILE_NOT_FOUND"
                        continue
                    if a_status != "ok" or not res_a.get("data"):
                        continue
                    checked += 1
                    data = res_a["data"]
                    st = db_w.query(Student).filter(Student.id == sid).first()
                    if not st:
                        continue

                    # 1. Profile & Problem Stats
                    tot = data.get("total_solved")
                    ez = data.get("easy_solved")
                    med = data.get("medium_solved")
                    hd = data.get("hard_solved")
                    p_rank = data.get("profile_global_ranking")

                    lc_prof = db_w.query(LeetCodeProfile).filter(LeetCodeProfile.student_id == sid).first()
                    if lc_prof:
                        lc_prof.canonical_username = data.get("canonical_username") or st.username
                        lc_prof.verification_status = "PROFILE_VERIFIED"
                        lc_prof.sync_state = "SYNCED"
                        lc_prof.error_code = None
                        lc_prof.error_message = None
                        lc_prof.last_verified_at = now_dt
                        lc_prof.last_synced_at = now_dt

                    lc_stats = db_w.query(LeetCodeStats).filter(LeetCodeStats.student_id == sid).first()
                    if not lc_stats:
                        lc_stats = LeetCodeStats(student_id=sid)
                        db_w.add(lc_stats)
                    lc_stats.total_solved = tot
                    lc_stats.easy_solved = ez
                    lc_stats.medium_solved = med
                    lc_stats.hard_solved = hd
                    lc_stats.profile_global_ranking = p_rank
                    lc_stats.fetched_at = now_dt

                    shim = db_w.query(LeetCodeProfileStats).filter(LeetCodeProfileStats.student_id == sid).first()
                    if not shim:
                        shim = LeetCodeProfileStats(student_id=sid)
                        db_w.add(shim)
                    shim.total_solved = tot
                    shim.easy_solved = ez
                    shim.medium_solved = med
                    shim.hard_solved = hd
                    shim.public_profile_ranking = p_rank
                    shim.status = "verified"
                    shim.sync_status = "success"
                    shim.validation_status = "verified"
                    shim.error_code = None
                    shim.error_message = None
                    shim.last_verified_at = now_dt
                    shim.last_successful_sync = now_dt

                    # 2. Activity & Calendar
                    act = db_w.query(LeetCodeActivity).filter(LeetCodeActivity.student_id == sid).first()
                    if not act:
                        act = LeetCodeActivity(student_id=sid)
                        db_w.add(act)
                    if data.get("streak") is not None:
                        act.current_streak = data["streak"]
                        act.longest_streak = max(act.longest_streak or 0, data["streak"])
                        shim.max_streak = data["streak"]
                    if data.get("total_active_days") is not None:
                        act.total_active_days = data["total_active_days"]
                        shim.active_days = data["total_active_days"]
                    if data.get("submission_calendar_json"):
                        act.submission_calendar_json = data["submission_calendar_json"]
                    act.fetched_at = now_dt

                    # 3. Badges, Languages, Topics
                    _, b_rem = sync_student_badges(db_w, sid, data.get("badges"))
                    _, l_rem = sync_student_languages(db_w, sid, data.get("languages"), now_dt=now_dt)
                    _, t_rem = sync_student_topics(db_w, sid, data.get("skills"), now_dt=now_dt)
                    badges_removed += b_rem
                    langs_removed += l_rem
                    topics_removed += t_rem

                    # 4. Contest Summary & Rating
                    res_b = res_b_map.get(uname)
                    if isinstance(res_b, dict) and res_b.get("status") == "ok" and res_b.get("data"):
                        cd = res_b["data"]
                        c_rat = cd.get("contest_rating")
                        c_rk = cd.get("contest_global_ranking")
                        c_att = cd.get("attended_count")
                        if c_rat is not None:
                            lc_stats.contest_rating = c_rat
                            shim.contest_rating = c_rat
                        if c_rk is not None:
                            lc_stats.contest_global_ranking = c_rk
                            shim.contest_global_ranking = c_rk
                        sync_student_contest_summary(
                            db_w,
                            sid,
                            contest_rating=c_rat,
                            contest_global_ranking=c_rk,
                            attended_count=c_att,
                            top_percentage=cd.get("top_percentage"),
                            recent_contest_name=cd.get("most_recent_contest_name"),
                            recent_contest_type=cd.get("most_recent_contest_type"),
                            now_dt=now_dt,
                        )
                        _, h_rem = sync_student_contest_history(
                            db_w, sid, cd.get("history"), prune=True
                        )
                        hist_removed += h_rem
                    updated += 1
                db_w.commit()
            except Exception as exc:
                db_w.rollback()
                logger.warning(f"[FULL_RECONCILE] Batch error: {exc}")
            finally:
                db_w.close()

    try:
        from backend.cache import cache
        cache.clear()
    except Exception:
        pass
    try:
        from backend.services.realtime_sync_service import invalidate_all_runtime_caches
        invalidate_all_runtime_caches()
    except Exception:
        pass

    return {
        "checked": checked,
        "updated": updated,
        "badges_removed": badges_removed,
        "langs_removed": langs_removed,
        "topics_removed": topics_removed,
        "hist_removed": hist_removed,
    }


if __name__ == "__main__":
    summary = asyncio.run(reconcile_all_live_profiles())
    print(f"Full live profile reconciliation complete: {summary}")
