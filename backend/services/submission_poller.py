import asyncio
import datetime
import httpx
from typing import List, Dict, Any

from sqlalchemy.orm import Session
from sqlalchemy import select, and_

from backend.database import SessionLocal
from backend.models import SubmissionLog, Student
from backend.logger import logger

GRAPHQL_URL = "https://leetcode.com/graphql"

_RECENT_SUB_QUERY = """
query userProfileUserQuestionProgressBySlug($username: String!) {
  recentAcSubmissionList(username: $username, limit: 75) {
    title
    titleSlug
    timestamp
  }
}
"""

def _make_headers(username: str) -> dict:
    return {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
        "Content-Type": "application/json",
        "Accept": "*/*",
        "Origin": "https://leetcode.com",
        "Referer": f"https://leetcode.com/u/{username}/",
    }

async def fetch_submissions_for_user(
    student_id: int, 
    username: str, 
    contest_id: str,
    problem_slugs: List[str],
    client: httpx.AsyncClient, 
    sem: asyncio.Semaphore,
    db: Session = None,  # kept optional for backward signature compatibility; HTTP phase does ZERO DB writes
):
    async with sem:
        await asyncio.sleep(0.25)

        headers = _make_headers(username)
        payload = {
            "query": _RECENT_SUB_QUERY, 
            "variables": {"username": username}, 
            "operationName": "userProfileUserQuestionProgressBySlug"
        }

        try:
            resp = await client.post(GRAPHQL_URL, json=payload, headers=headers)
            if resp.status_code == 200:
                body = resp.json()
                subs = body.get("data", {}).get("recentAcSubmissionList") or []
                return (student_id, subs)
        except Exception as e:
            logger.debug(f"[POLLER] Error fetching submissions for {username}: {e}")
        return (student_id, [])

async def run_submission_sweep():
    logger.info("[POLLER] Starting submission sweep for all active students.")
    db_read = SessionLocal()
    try:
        from backend.models import WeeklySession
        active_session = db_read.query(WeeklySession).order_by(WeeklySession.id.desc()).first()
        if not active_session:
            logger.warning("[POLLER] No active session found. Aborting sweep.")
            return

        contest_id = active_session.contest_name.lower().replace(" ", "-") if active_session.contest_name else "weekly-contest-unknown"
        
        problem_slugs = []
        try:
            from backend.services.live_contest_poller import live_contest_poller
            problem_slugs = live_contest_poller.sorted_question_slugs or []
        except Exception:
            pass
            
        if not problem_slugs:
            logger.warning(f"[POLLER] No problem slugs known for {contest_id}. Continuing with empty strict filter, nothing will match.")

        # Snapshot student IDs & usernames and close DB BEFORE network I/O
        student_rows = db_read.query(Student.id, Student.username).filter(
            Student.is_active == True,
            Student.username != None,
            Student.username != ""
        ).all()
    finally:
        db_read.close()

    if not student_rows:
        return

    # Bounded concurrent HTTP phase (zero DB lock held!)
    sem = asyncio.Semaphore(8)
    limits = httpx.Limits(max_keepalive_connections=8, max_connections=16)
    async with httpx.AsyncClient(limits=limits, timeout=15.0) as client:
        tasks = [
            fetch_submissions_for_user(sid, uname, contest_id, problem_slugs, client, sem)
            for sid, uname in student_rows
        ]
        results = await asyncio.gather(*tasks, return_exceptions=True)

    # Short chunked DB persistence phase (releases SQLite lock every 50 inserts)
    def _persist_submissions():
        from backend.database import commit_with_retry
        fetched_at = int(datetime.datetime.now(datetime.timezone.utc).timestamp())
        db = SessionLocal()
        try:
            existing_rows = db.query(
                SubmissionLog.student_id,
                SubmissionLog.title_slug,
                SubmissionLog.submitted_at,
            ).filter(SubmissionLog.contest_id == contest_id).all()
            existing_set = {(r[0], r[1], r[2]) for r in existing_rows}

            batch_count = 0
            for item in results:
                if isinstance(item, Exception) or not item:
                    continue
                sid, subs = item
                for sub in subs:
                    title_slug = sub.get("titleSlug")
                    try:
                        submitted_at = int(sub.get("timestamp", 0))
                    except (TypeError, ValueError):
                        continue
                    if not title_slug or not submitted_at:
                        continue
                    if problem_slugs and title_slug not in problem_slugs:
                        try:
                            from backend.services.live_contest_poller import live_contest_poller
                            live_contest_poller.register_discovered_question(title_slug)
                        except Exception:
                            pass
                    key = (sid, title_slug, submitted_at)
                    if key in existing_set:
                        continue
                    existing_set.add(key)
                    db.add(SubmissionLog(
                        student_id=sid,
                        contest_id=contest_id,
                        title_slug=title_slug,
                        submitted_at=submitted_at,
                        fetched_at=fetched_at,
                    ))
                    batch_count += 1
                    if batch_count >= 50:
                        commit_with_retry(db)
                        batch_count = 0
            if batch_count > 0:
                commit_with_retry(db)
        except Exception as e:
            logger.error(f"[POLLER] Persistence error: {e}")
            db.rollback()
        finally:
            db.close()

    await asyncio.to_thread(_persist_submissions)
    logger.info("[POLLER] Submission sweep completed.")
