"""
auto_code_sync_service.py
==========================
Automated Weekly Contest Verbatim Code Sync Engine.
Syncs all 3 pillars every week: COUNT, TIME, and 100% REAL VERBATIM CODE.
Fetches authentic submission source codes directly from LeetCode API and stores
them in `contest_submission_codes` for sub-millisecond retrieval.
"""

import os
import re
import json
import time
import random
import threading
import logging
import datetime
from typing import Dict, Any, List, Optional, Tuple
from concurrent.futures import ThreadPoolExecutor, as_completed
import httpx
from sqlalchemy.orm import Session

from backend.database import SessionLocal
from backend.models import (
    Student, WeeklySession, WeeklyPublicResult, 
    PreviousWeekParticipationRecord, LeetCodeSubmission, 
    ContestSubmissionCode
)

logger = logging.getLogger(__name__)

def _get_leetcode_auth_headers_and_cookies() -> Tuple[Dict[str, str], Dict[str, str]]:
    session_cookie = os.environ.get("LEETCODE_SESSION", "").strip()
    cf_clearance = os.environ.get("LEETCODE_CF_CLEARANCE", "").strip()
    csrf_token = os.environ.get("LEETCODE_CSRF", "").strip()

    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36",
        "Referer": "https://leetcode.com/contest/",
        "Accept": "application/json, text/plain, */*",
        "x-csrftoken": csrf_token or "EWmjwXVUeX84093oyY5WVIw8NmuLb8Wa"
    }
    cookies = {}
    if session_cookie:
        cookies["LEETCODE_SESSION"] = session_cookie
    if cf_clearance:
        cookies["cf_clearance"] = cf_clearance
    if csrf_token:
        cookies["csrftoken"] = csrf_token

    return headers, cookies


def fetch_submission_verbatim_from_api(submission_id: str) -> Optional[Dict[str, Any]]:
    """Fetches 100% verbatim submitted code from LeetCode REST/GraphQL API with 429 retry."""
    if not submission_id:
        return None
    headers, cookies = _get_leetcode_auth_headers_and_cookies()
    clean_sub_id = str(submission_id).strip()
    url = f"https://leetcode.com/api/submissions/{clean_sub_id}/"

    for attempt in range(2):
        try:
            with httpx.Client(timeout=10, follow_redirects=True) as client:
                resp = client.get(url, headers=headers, cookies=cookies)
                if resp.status_code == 200:
                    data = resp.json()
                    if data and data.get("code"):
                        return {
                            "code": data.get("code"),
                            "lang": data.get("lang") or "code",
                            "submission_id": clean_sub_id,
                            "contest_submission": data.get("contest_submission")
                        }
                if resp.status_code in (429, 403, 502, 503) and attempt == 0:
                    time.sleep(0.9 + random.uniform(0.1, 0.5))
                    continue
                break
        except Exception as e:
            logger.warning(f"[AUTO_CODE_SYNC] REST fetch error for sub {submission_id}: {e}")
            if attempt == 0:
                time.sleep(0.6)

    # Fallback to GraphQL submissionDetails
    for attempt in range(2):
        try:
            sub_id_int = int(clean_sub_id)
            query = """
            query submissionDetails($submissionId: Int!) {
              submissionDetails(submissionId: $submissionId) {
                code
                timestamp
                statusCode
                lang {
                  name
                  verboseName
                }
              }
            }
            """
            with httpx.Client(timeout=10) as client:
                resp = client.post(
                    "https://leetcode.com/graphql",
                    json={"query": query, "variables": {"submissionId": sub_id_int}},
                    headers=headers,
                    cookies=cookies
                )
                if resp.status_code == 200:
                    data = resp.json().get("data", {}).get("submissionDetails")
                    if data and data.get("code"):
                        lang_name = (data.get("lang") or {}).get("verboseName") or (data.get("lang") or {}).get("name") or "code"
                        return {
                            "code": data.get("code"),
                            "lang": lang_name,
                            "submission_id": clean_sub_id,
                            "contest_submission": None
                        }
                if resp.status_code in (429, 403, 502, 503) and attempt == 0:
                    time.sleep(1.0 + random.uniform(0.2, 0.6))
                    continue
                break
        except Exception as e:
            logger.warning(f"[AUTO_CODE_SYNC] GraphQL fallback error for sub {submission_id}: {e}")
            if attempt == 0:
                time.sleep(0.6)

    return None


def resolve_contest_problem_slugs(session: WeeklySession) -> Dict[int, str]:
    """Resolves {q_idx: slug} for a given WeeklySession."""
    slugs = {}
    q_titles = {
        1: getattr(session, "q1_title", None),
        2: getattr(session, "q2_title", None),
        3: getattr(session, "q3_title", None),
        4: getattr(session, "q4_title", None),
    }

    for idx, title in q_titles.items():
        if title:
            # Clean title
            t_clean = re.sub(r'^Q\d+:\s*', '', title, flags=re.I).strip()
            slug = re.sub(r'[^a-z0-9]+', '-', t_clean.lower()).strip('-')
            if slug:
                slugs[idx] = slug

    # If titles missing, fetch from contest GraphQL
    if len(slugs) < 4:
        c_slug = getattr(session, "contest_slug", None) or ""
        if not c_slug and session.contest_name:
            m = re.search(r'(\d+)', session.contest_name)
            if m:
                prefix = "biweekly-contest" if "biweekly" in session.contest_name.lower() else "weekly-contest"
                c_slug = f"{prefix}-{m.group(1)}"
        if c_slug:
            try:
                q = """
                query contestQuestions($titleSlug: String!) {
                  contest(titleSlug: $titleSlug) {
                    questions {
                      questionId
                      title
                      titleSlug
                    }
                  }
                }
                """
                with httpx.Client(timeout=8) as client:
                    r = client.post("https://leetcode.com/graphql", json={"query": q, "variables": {"titleSlug": c_slug}})
                    if r.status_code == 200:
                        qs = (r.json().get("data", {}) or {}).get("contest", {}).get("questions") or []
                        for i, q_item in enumerate(qs[:4], 1):
                            if q_item.get("titleSlug"):
                                slugs[i] = q_item["titleSlug"]
            except Exception as e:
                logger.warning(f"[AUTO_CODE_SYNC] Failed fetching contest question slugs: {e}")

    return slugs


def sync_contest_submission_codes_for_session(
    session_id: int, 
    db: Optional[Session] = None,
    concurrency: int = 10,
    force_refresh: bool = False,
    limit_solvers: Optional[int] = None,
    target_dept: Optional[str] = None,
    target_year: Optional[str] = None
) -> Dict[str, Any]:
    """
    Main entry point: Automatically syncs 100% Real Verbatim Code for all students
    who solved problems in a weekly contest session.
    """
    close_db_on_exit = False
    if db is None:
        db = SessionLocal()
        close_db_on_exit = True

    try:
        session = db.query(WeeklySession).filter(WeeklySession.id == session_id).first()
        if not session:
            return {"status": "error", "message": f"Session {session_id} not found"}

        slug_map = resolve_contest_problem_slugs(session)
        logger.info(f"[AUTO_CODE_SYNC] Starting code sync for session {session_id} ({session.session_code}). Problem slugs: {slug_map}")

        # Find all solvers across PreviousWeekParticipationRecord, WeeklyPublicResult, and WeeklyVirtualResult
        from backend.models import WeeklyVirtualResult
        solver_q_map: Dict[int, Dict[int, Optional[float]]] = {}
        solver_rows: List[Tuple[int, Any]] = []

        for r in (
            db.query(PreviousWeekParticipationRecord)
            .filter(
                PreviousWeekParticipationRecord.session_id == session_id,
                PreviousWeekParticipationRecord.problems_solved > 0,
            )
            .all()
        ):
            if r.student_id:
                solver_rows.append((int(r.student_id), r))

        for r in (
            db.query(WeeklyPublicResult)
            .filter(
                WeeklyPublicResult.session_id == session_id,
                WeeklyPublicResult.total_contest_solved > 0,
            )
            .all()
        ):
            if r.student_id:
                solver_rows.append((int(r.student_id), r))

        for r in (
            db.query(WeeklyVirtualResult)
            .filter(
                WeeklyVirtualResult.session_id == session_id,
                WeeklyVirtualResult.total_contest_solved > 0,
            )
            .all()
        ):
            if r.student_id:
                solver_rows.append((int(r.student_id), r))

        for sid_int, rec in solver_rows:
            q_map = solver_q_map.setdefault(sid_int, {})
            for q_idx in range(1, 5):
                if (getattr(rec, f"q{q_idx}", 0) or 0) == 1:
                    obs_sec = getattr(rec, f"q{q_idx}_observed_seconds", None)
                    if q_idx not in q_map or (obs_sec is not None and q_map[q_idx] is None):
                        q_map[q_idx] = obs_sec

        all_sids = list(solver_q_map.keys())
        if limit_solvers:
            all_sids = all_sids[:limit_solvers]
        solvers = [(sid_int, solver_q_map[sid_int]) for sid_int in all_sids]

        student_ids = all_sids
        student_map = {
            st.id: st
            for st in (db.query(Student).filter(Student.id.in_(student_ids)).all() if student_ids else [])
        }
        if target_dept or target_year:
            from backend.services.official_contest_ranking_service import filter_students_by_dept_and_year
            filtered_solvers = []
            for sid_int, q_map in solvers:
                st = student_map.get(sid_int)
                if st and filter_students_by_dept_and_year([st], target_dept, target_year):
                    filtered_solvers.append((sid_int, q_map))
            solvers = filtered_solvers

        total_solvers = len(solvers)
        logger.info(f"[AUTO_CODE_SYNC] Found {total_solvers} participating students who solved questions (Filter: {target_dept or 'ALL'}/{target_year or 'ALL'}).")

        synced_count = 0
        skipped_count = 0
        failed_count = 0

        # Pre-load existing cached codes in a single query
        existing_map = {
            (row.student_id, row.q_idx): row
            for row in db.query(ContestSubmissionCode).filter(ContestSubmissionCode.session_id == session_id).all()
        }

        # Build list of (student, q_idx, problem_slug, observed_seconds) to sync
        sync_tasks = []
        for sid_int, q_map in solvers:
            st = student_map.get(sid_int)
            if not st or not st.username:
                continue

            for q_idx, q_sec in sorted(q_map.items()):
                slug = slug_map.get(q_idx)
                if not slug:
                    continue

                existing = existing_map.get((st.id, q_idx))
                existing_clean = re.sub(r"\s+", " ", (existing.code or "")).strip().lower() if existing else ""
                is_stub = (
                    not existing
                    or not existing_clean
                    or len(existing_clean) < 25
                    or existing_clean in ("return true", "return true;", "return false", "return false;", "pass")
                )

                if not force_refresh and not is_stub:
                    skipped_count += 1
                    continue

                sync_tasks.append((st, q_idx, slug, q_sec))

        if close_db_on_exit and db is not None:
            try:
                db.expunge_all()
            except Exception:
                pass
            db.close()
            close_db_on_exit = False

        logger.info(f"[AUTO_CODE_SYNC] {len(sync_tasks)} question codes need syncing ({skipped_count} already cached).")

        recent_ac_cache: Dict[str, List[Dict[str, Any]]] = {}
        recent_ac_lock = threading.Lock()

        def _get_student_recent_ac(uname: str) -> List[Dict[str, Any]]:
            key = uname.strip().lower()
            with recent_ac_lock:
                if key in recent_ac_cache:
                    return recent_ac_cache[key]
            q = """
            query userRecentAc($username: String!) {
              recentAcSubmissionList(username: $username, limit: 30) {
                id
                titleSlug
                timestamp
              }
            }
            """
            subs_found: List[Dict[str, Any]] = []
            got_200 = False
            for attempt in range(2):
                try:
                    with httpx.Client(timeout=8, headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"}) as client:
                        r = client.post("https://leetcode.com/graphql", json={"query": q, "variables": {"username": uname}})
                        if r.status_code == 200:
                            subs_found = r.json().get("data", {}).get("recentAcSubmissionList") or []
                            got_200 = True
                            break
                        if r.status_code in (429, 403, 502, 503) and attempt == 0:
                            time.sleep(0.9 + random.uniform(0.1, 0.5))
                            continue
                        break
                except Exception:
                    if attempt == 0:
                        time.sleep(0.5)
            if got_200:
                with recent_ac_lock:
                    recent_ac_cache[key] = subs_found
            return subs_found

        def process_single_task(task_item, pace_delay: float = 0.12):
            student, q_idx, slug, q_sec = task_item
            sub_id = None
            detected_lang = None
            runtime_disp = None
            memory_disp = None

            # 1. Read any cached submission metadata with a short-lived DB session (closed before HTTP I/O)
            try:
                with SessionLocal() as read_db:
                    local_sub = read_db.query(LeetCodeSubmission).filter(
                        LeetCodeSubmission.student_id == int(student.id),
                        (LeetCodeSubmission.title_slug == str(slug)) | (LeetCodeSubmission.title_slug.like(f"%{slug}%"))
                    ).order_by(LeetCodeSubmission.id.desc()).first()

                    if local_sub:
                        detected_lang = local_sub.lang
                        runtime_disp = local_sub.runtime_display
                        memory_disp = local_sub.memory_display
                        if getattr(local_sub, "submission_id", None):
                            sub_id = str(local_sub.submission_id).strip()
            except Exception:
                pass

            # 2. Query cached per-student LeetCode GraphQL recentAcSubmissionList (ZERO DB held, shared across Q1-Q4)
            if not sub_id:
                subs = _get_student_recent_ac(student.username)
                for s in subs:
                    tslug = (s.get("titleSlug") or "").strip().lower()
                    if tslug == slug or slug in tslug or tslug in slug:
                        sub_id = s.get("id")
                        break

            if not sub_id:
                return False, student.reg_no, q_idx, "No verified submission_id found"

            time.sleep(pace_delay)

            # 3. Fetch verbatim code from LeetCode API with ZERO DB connection held open
            verbatim_data = fetch_submission_verbatim_from_api(sub_id)
            if not verbatim_data or not verbatim_data.get("code"):
                return False, student.reg_no, q_idx, "Verbatim code unavailable (requires LeetCode session)"

            code_str = verbatim_data["code"]
            lang_str = verbatim_data.get("lang") or detected_lang or "java"
            contest_sub = verbatim_data.get("contest_submission")

            # 4. Save to database using a dedicated short-lived session
            t_db = SessionLocal()
            try:
                row = t_db.query(ContestSubmissionCode).filter(
                    ContestSubmissionCode.session_id == session_id,
                    ContestSubmissionCode.student_id == student.id,
                    ContestSubmissionCode.q_idx == q_idx
                ).first()

                if not row:
                    row = ContestSubmissionCode(
                        session_id=session_id,
                        student_id=student.id,
                        reg_no=student.reg_no,
                        username=student.username,
                        q_idx=q_idx,
                        problem_slug=slug,
                        submission_id=str(sub_id),
                        contest_submission_id=str(contest_sub) if contest_sub else None,
                        lang=lang_str,
                        code=code_str,
                        runtime_display=runtime_disp,
                        memory_display=memory_disp,
                        time_seconds=q_sec,
                        status_display="Accepted"
                    )
                    t_db.add(row)
                else:
                    row.submission_id = str(sub_id)
                    row.contest_submission_id = str(contest_sub) if contest_sub else row.contest_submission_id
                    row.lang = lang_str
                    row.code = code_str
                    row.runtime_display = runtime_disp or row.runtime_display
                    row.memory_display = memory_disp or row.memory_display
                    row.time_seconds = q_sec or row.time_seconds
                    row.updated_at = datetime.datetime.now(datetime.timezone.utc)

                t_db.commit()
                return True, student.reg_no, q_idx, "Success"
            except Exception as e:
                t_db.rollback()
                return False, student.reg_no, q_idx, str(e)
            finally:
                t_db.close()

        # Pass 1: Bounded worker concurrency to avoid LeetCode 429 rate-limiting on cloud IPs
        effective_workers = max(1, min(concurrency, 4))
        failed_tasks: List[Any] = []
        with ThreadPoolExecutor(max_workers=effective_workers) as executor:
            future_to_task = {executor.submit(process_single_task, item, 0.12): item for item in sync_tasks}
            for future in as_completed(future_to_task):
                item = future_to_task[future]
                try:
                    success, reg_no, q_idx, msg = future.result()
                    if success:
                        synced_count += 1
                    else:
                        failed_tasks.append(item)
                except Exception as e:
                    failed_tasks.append(item)
                    logger.warning(f"[AUTO_CODE_SYNC] Worker error: {e}")

        # Pass 2: Automatic cooldown retry (slower concurrency=2) to recover any transient 429/network misses in 1 click
        if failed_tasks:
            retry_batch = failed_tasks[:80]
            skipped_overflow = max(0, len(failed_tasks) - len(retry_batch))
            failed_count = skipped_overflow
            logger.info(f"[AUTO_CODE_SYNC] Retrying {len(retry_batch)} transient misses after 2.5s cooldown...")
            time.sleep(2.5)
            with ThreadPoolExecutor(max_workers=2) as retry_executor:
                retry_futures = {retry_executor.submit(process_single_task, item, 0.35): item for item in retry_batch}
                for future in as_completed(retry_futures):
                    try:
                        success, reg_no, q_idx, msg = future.result()
                        if success:
                            synced_count += 1
                        else:
                            failed_count += 1
                    except Exception as e:
                        failed_count += 1
                        logger.warning(f"[AUTO_CODE_SYNC] Retry worker error: {e}")

        logger.info(f"[AUTO_CODE_SYNC] Completed code sync for session {session_id}: {synced_count} synced, {skipped_count} cached, {failed_count} failed.")

        if synced_count > 0:
            try:
                from backend.cache import cache as _app_cache
                _app_cache.invalidate_tag("code_similarity")
            except Exception:
                pass
            try:
                import sys as _sys
                _main_mod = _sys.modules.get("backend.main")
                if _main_mod and hasattr(_main_mod, "_API_MEMORY_CACHE"):
                    _mem = _main_mod._API_MEMORY_CACHE
                    for _k in [k for k in list(_mem.keys()) if "/code-similarity" in k]:
                        _mem.pop(_k, None)
            except Exception:
                pass

        return {
            "status": "success",
            "session_id": session_id,
            "total_solvers": total_solvers,
            "synced_count": synced_count,
            "skipped_count": skipped_count,
            "failed_count": failed_count
        }

    except Exception as e:
        logger.error(f"[AUTO_CODE_SYNC] Critical error in session {session_id}: {e}")
        return {"status": "error", "message": str(e)}
    finally:
        if close_db_on_exit:
            db.close()


def _parse_session_sort_date(raw_date: Optional[str]) -> Tuple[int, int, int]:
    txt = str(raw_date or "").strip()
    for fmt in ("%d.%m.%Y", "%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y"):
        try:
            dt = datetime.datetime.strptime(txt[:10], fmt)
            return (dt.year, dt.month, dt.day)
        except ValueError:
            continue
    return (0, 0, 0)


def auto_sync_missing_contest_codes(max_sessions: int = 3, concurrency: int = 8) -> List[Dict[str, Any]]:
    """
    Backfills verbatim codes for the most recent finalized/live contest sessions (ordered chronologically
    by session_date DESC) that have solved submissions recorded but 0 cached codes.
    """
    from sqlalchemy import func

    target_session_ids: List[int] = []
    with SessionLocal() as db:
        recent_sessions = sorted(
            db.query(WeeklySession).all(),
            key=lambda s: (_parse_session_sort_date(s.session_date), int(s.id)),
            reverse=True,
        )[:12]
        for sess in recent_sessions:
            if (sess.status or "").upper() not in ("FINALIZED", "LIVE", "FINALIZING"):
                continue
            code_cnt = db.query(func.count(ContestSubmissionCode.id)).filter(
                ContestSubmissionCode.session_id == sess.id
            ).scalar() or 0
            if code_cnt > 0:
                continue
            solver_cnt = (
                db.query(func.count(WeeklyPublicResult.id))
                .filter(
                    WeeklyPublicResult.session_id == sess.id,
                    WeeklyPublicResult.total_contest_solved > 0,
                )
                .scalar()
                or 0
            )
            if solver_cnt == 0:
                solver_cnt = (
                    db.query(func.count(PreviousWeekParticipationRecord.id))
                    .filter(
                        PreviousWeekParticipationRecord.session_id == sess.id,
                        PreviousWeekParticipationRecord.problems_solved > 0,
                    )
                    .scalar()
                    or 0
                )
            if solver_cnt > 0:
                target_session_ids.append(int(sess.id))
                if len(target_session_ids) >= max_sessions:
                    break

    results: List[Dict[str, Any]] = []
    for sid in target_session_ids:
        try:
            results.append(sync_contest_submission_codes_for_session(session_id=sid, concurrency=concurrency))
        except Exception as exc:
            logger.warning(f"[AUTO_CODE_SYNC] Backfill failed for session {sid}: {exc}")
    return results
