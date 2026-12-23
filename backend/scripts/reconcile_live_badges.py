"""
Reconcile existing lc_badges rows against live LeetCode GraphQL matchedUser.badges[].

Usage:
    python -m backend.scripts.reconcile_live_badges
"""
import asyncio
from typing import Dict, List, Set

from backend.database import SessionLocal
from backend.leetcode_fetcher import fetch_profile_and_stats_batched
from backend.models import LeetCodeBadge, LeetCodeProfile, Student
from backend.services.badge_sync import sync_student_badges
from backend.logger import logger


async def reconcile_all_student_badges(batch_size: int = 25) -> Dict[str, int]:
    db = SessionLocal()
    try:
        rows = (
            db.query(Student.id, Student.username, LeetCodeProfile.canonical_username)
            .join(LeetCodeBadge, LeetCodeBadge.student_id == Student.id)
            .outerjoin(LeetCodeProfile, LeetCodeProfile.student_id == Student.id)
            .distinct()
            .all()
        )
        # Also include students with no badges currently only if needed? No, focus on students with existing rows first.
        targets: Dict[int, str] = {}
        for sid, uname, cname in rows:
            handle = (cname or uname or "").strip()
            if handle:
                targets[sid] = handle
    finally:
        db.close()

    if not targets:
        return {"checked": 0, "updated": 0, "removed": 0}

    import httpx

    sid_list = list(targets.keys())
    total_removed = 0
    total_upserted = 0
    checked = 0

    timeout_cfg = httpx.Timeout(connect=10.0, read=25.0, write=10.0, pool=10.0)
    async with httpx.AsyncClient(timeout=timeout_cfg, follow_redirects=True, http2=False) as client:
        for i in range(0, len(sid_list), batch_size):
            chunk_sids = sid_list[i : i + batch_size]
            chunk_usernames = list({targets[sid].lower() for sid in chunk_sids})
            res_map = await fetch_profile_and_stats_batched(chunk_usernames, client)

            db_w = SessionLocal()
            try:
                for sid in chunk_sids:
                    uname_lower = targets[sid].lower()
                    res = res_map.get(uname_lower)
                    if not isinstance(res, dict) or res.get("status") != "ok":
                        continue
                    data = res.get("data") or {}
                    badges = data.get("badges")
                    if isinstance(badges, list):
                        upserted, removed = sync_student_badges(db_w, sid, badges)
                        total_upserted += upserted
                        total_removed += removed
                        checked += 1
                db_w.commit()
            except Exception as exc:
                db_w.rollback()
                logger.warning(f"[BADGE_RECONCILE] Batch commit error: {exc}")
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

    return {"checked": checked, "upserted": total_upserted, "removed": total_removed}


if __name__ == "__main__":
    summary = asyncio.run(reconcile_all_student_badges())
    print(f"Badge reconciliation complete: {summary}")
