"""
verify_weekly_contests_510_532.py
================================================================================
End-to-End Parity Auditor & Optional Reconciler for Weekly Contests 510 - 532.

Verifies (and optionally reconciles with --reconcile):
1. Live LeetCode GraphQL contest metadata (startTime & 4 problem slugs) for WC 510..532
   vs WeeklySession metadata & derive_contest_datetime().
2. Database structural integrity for WC 510..532:
   - Missing or unfinalized sessions, duplicate rows, q1+q2+q3+q4 == total_contest_solved,
     and WeeklySession counters vs actual active student rows.
3. Website API parity for WC 510..532:
   - /summary (_get_fast_contest_summary) vs build_canonical_contest_dataset &
     get_normalized_contest_data (reconciliation PASSED, exact metric alignment).
4. Live LeetCode GraphQL Student-Level Parity across WC 510..532:
   - Compares official `userContestRankingHistory(username)` (attended, problemsSolved,
     ranking, rating) against DB (`WeeklyPublicResult`) AND Canonical Website API rows.
   - For the latest Sunday contest (e.g. WC 532) before LeetCode publishes official
     ratings in `userContestRankingHistory`, cross-checks `recentAcSubmissionList` +
     `contestQuestionList` slugs in the exact [startTime, startTime+5400] window
     (without false-negatives if the student's 20-item recent list rolled past Sunday).

Usage:
  Verify only (default, sample cohort + key handles):
    python backend/scripts/verify_weekly_contests_510_532.py
  Verify full active student cohort (EC2 production audit):
    python backend/scripts/verify_weekly_contests_510_532.py --all-students
  Reconcile DB from live LeetCode & re-verify:
    python backend/scripts/verify_weekly_contests_510_532.py --all-students --reconcile
================================================================================
"""

from __future__ import annotations

import argparse
import asyncio
import datetime
import os
import re
import sys
from typing import Any, Dict, List, Optional, Tuple

import httpx
import pytz
from sqlalchemy import func

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "../..")))
if os.path.isdir("/var/www/leetcode-tracker"):
    sys.path.insert(0, "/var/www/leetcode-tracker")

from backend.cache import cache
from backend.constants import is_test_student_record
from backend.database import SessionLocal
from backend.models import (
    PreviousWeekParticipationRecord,
    Student,
    WeeklyPublicResult,
    WeeklySession,
    WeeklyVirtualResult,
)
from backend.routes.weekly_contests import (
    _get_fast_contest_summary,
    delete_weekly_session,
    get_normalized_contest_data,
)
from backend.services.canonical_contest_engine import (
    build_canonical_contest_dataset,
    derive_contest_datetime,
    invalidate_canonical_cache,
)

GRAPHQL_URL = "https://leetcode.com/graphql"
HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
    ),
    "Content-Type": "application/json",
    "Referer": "https://leetcode.com",
}

CONTEST_META_QUERY = """
query contestMeta($slug: String!) {
  contestDetail(contestSlug: $slug) {
    titleSlug
    startTime
    duration
  }
  contestQuestionList(contestSlug: $slug) {
    title
    titleSlug
    questionId
  }
}
"""

USER_HISTORY_AND_RECENT_QUERY = """
query userContestAndRecent($username: String!, $limit: Int!) {
  userContestRankingHistory(username: $username) {
    attended
    problemsSolved
    totalProblems
    finishTimeInSeconds
    rating
    ranking
    contest {
      title
      startTime
    }
  }
  recentAcSubmissionList(username: $username, limit: $limit) {
    id
    title
    titleSlug
    timestamp
  }
}
"""

IST_TZ = pytz.timezone("Asia/Kolkata")
KEY_HANDLES = ["nanthishvaran_07", "dhanu2006", "Amruthauma", "Sathyanarayanan_11062006"]


def _extract_wc_number(text: Optional[str]) -> Optional[int]:
    if not text:
        return None
    s = str(text).strip().lower()
    if "biweekly" in s:
        return None
    m = re.search(r"weekly[- ]contest[- ](\d+)", s)
    if m:
        return int(m.group(1))
    return None


def _parse_iso_utc_ts(val: Any) -> Optional[int]:
    if val is None:
        return None
    if isinstance(val, (int, float)):
        return int(val)
    try:
        dt = datetime.datetime.fromisoformat(str(val).replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=datetime.timezone.utc)
        return int(dt.timestamp())
    except Exception:
        return None


def _parse_session_date(val: Any) -> Optional[datetime.date]:
    if not val:
        return None
    if isinstance(val, datetime.date):
        return val
    parts = [int(p) for p in str(val).replace(".", "-").split("-") if p.isdigit()]
    if len(parts) < 3:
        return None
    if parts[0] > 1000:
        return datetime.date(parts[0], parts[1], parts[2])
    return datetime.date(parts[2], parts[1], parts[0])


def _normalize_q_flags(
    solved: int, q1: Optional[int], q2: Optional[int], q3: Optional[int], q4: Optional[int]
) -> Tuple[int, int, int, int]:
    solved_clamped = max(0, min(4, int(solved or 0)))
    b1 = 1 if (q1 or 0) > 0 else 0
    b2 = 1 if (q2 or 0) > 0 else 0
    b3 = 1 if (q3 or 0) > 0 else 0
    b4 = 1 if (q4 or 0) > 0 else 0
    if (b1 + b2 + b3 + b4) == solved_clamped:
        return (b1, b2, b3, b4)
    return (
        1 if solved_clamped >= 1 else 0,
        1 if solved_clamped >= 2 else 0,
        1 if solved_clamped >= 3 else 0,
        1 if solved_clamped >= 4 else 0,
    )


def _calc_score(q1: int, q2: int, q3: int, q4: int) -> int:
    return (q1 * 3) + (q2 * 4) + (q3 * 5) + (q4 * 6)


async def _gql_post(client: httpx.AsyncClient, payload: Dict[str, Any], sem: asyncio.Semaphore) -> Optional[Dict[str, Any]]:
    async with sem:
        for attempt in range(4):
            try:
                resp = await client.post(GRAPHQL_URL, json=payload, headers=HEADERS, timeout=15.0)
                if resp.status_code == 200:
                    body = resp.json()
                    if isinstance(body, dict) and body.get("data"):
                        return body["data"]
                elif resp.status_code in (429, 502, 503):
                    await asyncio.sleep(1.5 * (attempt + 1))
                    continue
            except Exception:
                await asyncio.sleep(0.75 * (attempt + 1))
    return None


async def _fetch_all_contest_meta(
    client: httpx.AsyncClient, min_c: int, max_c: int, sem: asyncio.Semaphore
) -> Dict[int, Dict[str, Any]]:
    tasks = {}
    for c_num in range(min_c, max_c + 1):
        slug = f"weekly-contest-{c_num}"
        tasks[c_num] = _gql_post(
            client,
            {"query": CONTEST_META_QUERY, "variables": {"slug": slug}},
            sem,
        )
    results = await asyncio.gather(*tasks.values(), return_exceptions=True)
    meta_map: Dict[int, Dict[str, Any]] = {}
    for c_num, res in zip(tasks.keys(), results):
        if not isinstance(res, dict):
            continue
        detail = res.get("contestDetail") or {}
        q_list = res.get("contestQuestionList") or []
        start_ts = _parse_iso_utc_ts(detail.get("startTime"))
        duration = int(detail.get("duration") or 5400)
        slugs = [q.get("titleSlug") for q in q_list if q.get("titleSlug")]
        meta_map[c_num] = {
            "contest_num": c_num,
            "slug": detail.get("titleSlug") or f"weekly-contest-{c_num}",
            "start_ts": start_ts,
            "duration": duration,
            "question_slugs": slugs,
        }
    return meta_map


async def _fetch_students_live(
    client: httpx.AsyncClient, handles: List[str], sem: asyncio.Semaphore
) -> Dict[str, Optional[Dict[str, Any]]]:
    clean_handles = []
    seen = set()
    for h in handles:
        c = (h or "").strip()
        if c and c.lower() not in seen and c.upper() not in ("USERNAME_NOT_FOUND", "UNLINKED", "NO_HANDLE", "NONE", "NULL"):
            seen.add(c.lower())
            clean_handles.append(c)

    async def _one(h: str) -> Tuple[str, Optional[Dict[str, Any]]]:
        data = await _gql_post(
            client,
            {"query": USER_HISTORY_AND_RECENT_QUERY, "variables": {"username": h, "limit": 20}},
            sem,
        )
        return h.lower(), data

    pairs = await asyncio.gather(*[_one(h) for h in clean_handles], return_exceptions=True)
    out: Dict[str, Optional[Dict[str, Any]]] = {}
    for item in pairs:
        if isinstance(item, tuple):
            out[item[0]] = item[1]
    return out


def _select_target_students(
    db,
    all_students_flag: bool,
    handles_csv: Optional[str],
    sample_limit: int,
) -> Tuple[List[Student], List[Student]]:
    all_active = [
        s
        for s in db.query(Student)
        .filter((Student.is_active == True) | (Student.is_active.is_(None)))
        .order_by(Student.id.asc())
        .all()
        if not is_test_student_record(getattr(s, "reg_no", None), getattr(s, "name", None))
    ]

    if all_students_flag:
        return all_active, all_active

    by_uname = {(s.username or "").strip().lower(): s for s in all_active if s.username}
    selected: List[Student] = []
    seen_ids = set()

    requested = [h.strip().lower() for h in (handles_csv or "").split(",") if h.strip()]
    priority = requested if requested else [h.lower() for h in KEY_HANDLES]
    for h in priority:
        st = by_uname.get(h)
        if st and st.id not in seen_ids:
            selected.append(st)
            seen_ids.add(st.id)

    if not requested:
        for st in all_active:
            if st.id in seen_ids:
                continue
            uname = (st.username or "").strip()
            if not uname or uname.upper() in ("USERNAME_NOT_FOUND", "UNLINKED", "NO_HANDLE"):
                continue
            selected.append(st)
            seen_ids.add(st.id)
            if len(selected) >= max(sample_limit, len(priority)):
                break

    return all_active, selected


async def run_audit_and_reconcile(
    min_contest: int,
    max_contest: int,
    all_students: bool,
    handles_csv: Optional[str],
    sample_limit: int,
    concurrency: int,
    reconcile: bool,
    cleanup_test_sessions: bool,
) -> int:
    db = SessionLocal()
    try:
        master_students, target_students = _select_target_students(
            db, all_students, handles_csv, sample_limit
        )
        from collections import defaultdict
        _by_handle: Dict[str, List[Student]] = defaultdict(list)
        for _s in master_students:
            _u = (_s.username or "").strip().lower()
            if _u and _u.upper() not in ("USERNAME_NOT_FOUND", "UNLINKED", "NO_HANDLE", "NONE", "NULL"):
                _by_handle[_u].append(_s)
        duplicate_handles: Dict[str, List[Student]] = {k: v for k, v in _by_handle.items() if len(v) > 1}

        print("=" * 88)
        print(
            f"WEEKLY CONTESTS {min_contest}-{max_contest} LIVE LEETCODE PARITY AUDIT "
            f"[mode={'RECONCILE' if reconcile else 'VERIFY-ONLY'}]"
        )
        print(
            f"Master active real students: {len(master_students)} | "
            f"Live LeetCode check cohort: {len(target_students)}"
        )
        if duplicate_handles:
            print(f"[DUPLICATE_HANDLES] Found {len(duplicate_handles)} shared handle(s) isolated as DATA_ERROR:")
            for _dh, _dstuds in sorted(duplicate_handles.items()):
                _pairs = ", ".join(f"{s.reg_no} ({s.name})" for s in _dstuds)
                print(f"  - @{_dh} -> {_pairs}")
        print("=" * 88)

        sem = asyncio.Semaphore(concurrency)
        async with httpx.AsyncClient(
            limits=httpx.Limits(max_connections=concurrency * 2, max_keepalive_connections=concurrency)
        ) as client:
            meta_map = await _fetch_all_contest_meta(client, min_contest, max_contest, sem)
            live_by_handle = await _fetch_students_live(
                client, [str(s.username or "") for s in target_students], sem
            )

        # Determine which contests already have official published history on LeetCode
        published_contests = set()
        history_index_by_handle: Dict[str, Dict[int, Dict[str, Any]]] = {}
        recent_acs_by_handle: Dict[str, List[Dict[str, Any]]] = {}

        for h_low, payload in live_by_handle.items():
            if not payload:
                continue
            hist_map: Dict[int, Dict[str, Any]] = {}
            for entry in payload.get("userContestRankingHistory") or []:
                c_num = _extract_wc_number((entry.get("contest") or {}).get("title"))
                if c_num is not None and min_contest <= c_num <= max_contest:
                    hist_map[c_num] = entry
                    published_contests.add(c_num)
            history_index_by_handle[h_low] = hist_map
            recent_acs_by_handle[h_low] = payload.get("recentAcSubmissionList") or []

        max_published = max(published_contests) if published_contests else min_contest - 1
        print(
            f"LeetCode Contest Metadata fetched: {len(meta_map)}/{max_contest - min_contest + 1} | "
            f"Official rating history published through: WC {max_published}"
        )

        # Map WeeklySession by WC contest number
        all_sessions = db.query(WeeklySession).all()
        session_by_wc: Dict[int, WeeklySession] = {}
        test_sessions_found: List[WeeklySession] = []
        for s in all_sessions:
            cid_low = str(s.contest_id or "").lower()
            cname_low = str(s.contest_name or "").lower()
            if re.search(r"(^|[-_ ])test($|[-_ ])", cid_low) or re.search(r"(^|[-_ ])test($|[-_ ])", cname_low):
                test_sessions_found.append(s)
                continue
            c_num = _extract_wc_number(s.contest_id) or _extract_wc_number(s.contest_name)
            if c_num is not None and min_contest <= c_num <= max_contest:
                session_by_wc[c_num] = s

        if cleanup_test_sessions and reconcile and test_sessions_found:
            for ts in test_sessions_found:
                if str(ts.status or "").upper() == "LIVE":
                    ts.status = "FINALIZED"
                    db.flush()
                delete_weekly_session(session_id=ts.id, db=db, current_user=None)
            print(f"[CLEANUP] Removed {len(test_sessions_found)} test WeeklySession records.")
        elif test_sessions_found:
            print(
                f"[NOTE] Found {len(test_sessions_found)} leftover test WeeklySession rows "
                f"({[s.contest_id for s in test_sessions_found]})."
            )

        # Reconcile phase (ONLY if --reconcile is passed)
        if reconcile:
            repaired_sessions = 0
            repaired_rows = 0
            for c_num in range(min_contest, max_contest + 1):
                meta = meta_map.get(c_num) or {}
                start_ts = meta.get("start_ts")
                lc_date_str = (
                    datetime.datetime.fromtimestamp(start_ts, tz=datetime.timezone.utc)
                    .astimezone(IST_TZ)
                    .strftime("%d.%m.%Y")
                    if start_ts
                    else derive_contest_datetime(f"Weekly Contest {c_num}").strftime("%d.%m.%Y")
                )

                sess = session_by_wc.get(c_num)
                if not sess:
                    sess = WeeklySession(
                        contest_id=f"weekly-contest-{c_num}",
                        contest_name=f"Weekly Contest {c_num}",
                        session_date=lc_date_str,
                        status="FINALIZED",
                        finalized=True,
                        total_students=len(master_students),
                    )
                    db.add(sess)
                    db.flush()
                    session_by_wc[c_num] = sess
                    repaired_sessions += 1

                # Ensure session metadata matches real Sunday date & FINALIZED state
                if sess.status != "FINALIZED" or not sess.finalized:
                    sess.status = "FINALIZED"
                    sess.finalized = True
                if start_ts:
                    actual_ist_date = (
                        datetime.datetime.fromtimestamp(start_ts, tz=datetime.timezone.utc)
                        .astimezone(IST_TZ)
                        .date()
                    )
                    if _parse_session_date(sess.session_date) != actual_ist_date:
                        sess.session_date = actual_ist_date.strftime("%d.%m.%Y")

                # Load existing rows for session
                pub_map: Dict[int, WeeklyPublicResult] = {}
                for row in (
                    db.query(WeeklyPublicResult)
                    .filter(WeeklyPublicResult.session_id == sess.id)
                    .order_by(WeeklyPublicResult.id.asc())
                    .all()
                ):
                    if row.student_id in pub_map:
                        db.delete(row)
                    else:
                        pub_map[row.student_id] = row

                pw_map = {
                    row.student_id: row
                    for row in db.query(PreviousWeekParticipationRecord)
                    .filter(PreviousWeekParticipationRecord.session_id == sess.id)
                    .all()
                }

                is_published = c_num in published_contests or c_num <= max_published
                q_slugs = set(meta.get("question_slugs") or [])
                win_start = start_ts or 0
                win_end = win_start + int(meta.get("duration") or 5400)

                for st in target_students:
                    h_low = (st.username or "").strip().lower()
                    if h_low not in live_by_handle or live_by_handle[h_low] is None:
                        continue  # GraphQL unreachable/skipped for this handle -> do not mutate

                    dept_code = st.department.code if st.department else "CSE(CS)"
                    yr = st.year_level or "III"
                    wpr = pub_map.get(st.id)
                    pwpr = pw_map.get(st.id)

                    if is_published:
                        entry = history_index_by_handle.get(h_low, {}).get(c_num)
                        attended = bool(entry and entry.get("attended") is True)
                        if attended:
                            solved = int(entry.get("problemsSolved") or 0)
                            rank = int(entry["ranking"]) if entry.get("ranking") is not None else None
                            rating = round(float(entry["rating"]), 2) if entry.get("rating") is not None else None
                            q1, q2, q3, q4 = _normalize_q_flags(
                                solved,
                                getattr(wpr, "q1", 0),
                                getattr(wpr, "q2", 0),
                                getattr(wpr, "q3", 0),
                                getattr(wpr, "q4", 0),
                            )
                            score = _calc_score(q1, q2, q3, q4)
                            status_str = "PUBLIC_ATTENDED"
                        else:
                            solved = 0
                            rank = None
                            rating = None
                            q1 = q2 = q3 = q4 = 0
                            score = 0
                            status_str = "PUBLIC_NOT_ATTENDED"

                        if not wpr:
                            wpr = WeeklyPublicResult(
                                session_id=sess.id,
                                student_id=st.id,
                                reg_no=st.reg_no,
                                name=st.name,
                                dept=dept_code,
                                year=yr,
                                participation_status=status_str,
                                q1=q1,
                                q2=q2,
                                q3=q3,
                                q4=q4,
                                total_contest_solved=solved,
                                contest_score=score,
                                contest_rank=rank,
                                contest_rating=rating,
                                fetch_status="SUCCESS",
                                confidence="VERIFIED",
                            )
                            db.add(wpr)
                            pub_map[st.id] = wpr
                            repaired_rows += 1
                        else:
                            changed = (
                                wpr.participation_status != status_str
                                or (wpr.total_contest_solved or 0) != solved
                                or (wpr.q1 or 0) != q1
                                or (wpr.q2 or 0) != q2
                                or (wpr.q3 or 0) != q3
                                or (wpr.q4 or 0) != q4
                                or wpr.contest_rank != rank
                                or (round(float(wpr.contest_rating), 2) if wpr.contest_rating is not None else None) != rating
                                or wpr.fetch_status != "SUCCESS"
                                or wpr.confidence != "VERIFIED"
                            )
                            if changed:
                                wpr.participation_status = status_str
                                wpr.q1, wpr.q2, wpr.q3, wpr.q4 = q1, q2, q3, q4
                                wpr.total_contest_solved = solved
                                wpr.contest_score = score
                                wpr.contest_rank = rank
                                wpr.contest_rating = rating
                                wpr.fetch_status = "SUCCESS"
                                wpr.confidence = "VERIFIED"
                                repaired_rows += 1

                        if pwpr:
                            pwpr.participation_type = "PUBLIC" if attended else "NOT_ATTENDED"
                            pwpr.q1, pwpr.q2, pwpr.q3, pwpr.q4 = q1, q2, q3, q4
                            pwpr.problems_solved = solved
                            pwpr.official_score = score
                            pwpr.official_rank = rank
                            pwpr.verification_status = "VERIFIED"
                    else:
                        # Latest contest before official rating publication (e.g. WC 532):
                        # Only upgrade from verified recentAcSubmissionList matches inside contest window.
                        if q_slugs and win_start > 0:
                            recent_acs = recent_acs_by_handle.get(h_low, [])
                            solved_in_win = {
                                ac.get("titleSlug")
                                for ac in recent_acs
                                if ac.get("titleSlug") in q_slugs
                                and win_start <= int(ac.get("timestamp") or 0) <= win_end
                            }
                            if solved_in_win:
                                q_order = list(meta.get("question_slugs") or [])
                                flags = [1 if (i < len(q_order) and q_order[i] in solved_in_win) else 0 for i in range(4)]
                                solved = sum(flags)
                                if not wpr:
                                    wpr = WeeklyPublicResult(
                                        session_id=sess.id,
                                        student_id=st.id,
                                        reg_no=st.reg_no,
                                        name=st.name,
                                        dept=dept_code,
                                        year=yr,
                                        participation_status="PUBLIC_ATTENDED",
                                        q1=flags[0],
                                        q2=flags[1],
                                        q3=flags[2],
                                        q4=flags[3],
                                        total_contest_solved=solved,
                                        contest_score=_calc_score(*flags),
                                        fetch_status="SUCCESS",
                                        confidence="VERIFIED",
                                    )
                                    db.add(wpr)
                                    repaired_rows += 1
                                elif (wpr.total_contest_solved or 0) < solved or wpr.participation_status in ("PENDING", "ABSENT", "PUBLIC_NOT_ATTENDED", "NOT_ATTENDED"):
                                    wpr.participation_status = "PUBLIC_ATTENDED"
                                    wpr.q1, wpr.q2, wpr.q3, wpr.q4 = flags
                                    wpr.total_contest_solved = solved
                                    wpr.contest_score = _calc_score(*flags)
                                    wpr.fetch_status = "SUCCESS"
                                    wpr.confidence = "VERIFIED"
                                    repaired_rows += 1

                # Recalculate session summary counters accurately across master_students
                master_ids = {s.id for s in master_students}
                all_pub = [r for r in db.query(WeeklyPublicResult).filter(WeeklyPublicResult.session_id == sess.id).all() if r.student_id in master_ids]
                all_virt = [r for r in db.query(WeeklyVirtualResult).filter(WeeklyVirtualResult.session_id == sess.id).all() if r.student_id in master_ids]
                pub_att_ids = {
                    r.student_id for r in all_pub if (r.participation_status or "").upper() in ("PUBLIC", "PUBLIC_ATTENDED", "ATTENDED")
                }
                virt_ids = {
                    r.student_id for r in all_virt if (r.participation_status or "").upper() in ("VIRTUAL", "VIRTUAL_ATTENDED") and r.student_id not in pub_att_ids
                } | {
                    r.student_id for r in all_pub if (r.participation_status or "").upper() in ("VIRTUAL", "VIRTUAL_ATTENDED") and r.student_id not in pub_att_ids
                }
                sess.official_participants = len(pub_att_ids)
                sess.virtual_participants = len(virt_ids)
                sess.not_participated = max(0, len(master_ids) - len(pub_att_ids) - len(virt_ids))
                sess.total_students = len(master_ids)
                db.commit()
                invalidate_canonical_cache(sess.id)

            cache.clear()
            print(f"[RECONCILE COMPLETE] sessions_created={repaired_sessions}, student_rows_repaired={repaired_rows}")
            print("-" * 88)

        # VERIFICATION MATRIX ACROSS WC 510..532
        total_mismatches = 0
        sample_mismatches_log: List[str] = []

        print(f"{'Contest':<10} {'DateParity':<11} {'DB_Pub':>6} {'API_Pub':>7} {'API_Sum':>7} {'QSumErr':>7} {'LiveMism':>8} {'Status'}")
        print("-" * 88)

        for c_num in range(min_contest, max_contest + 1):
            sess = session_by_wc.get(c_num)
            meta = meta_map.get(c_num) or {}
            start_ts = meta.get("start_ts")

            if not sess:
                total_mismatches += 1
                print(f"WC {c_num:<7} {'MISSING':<11} {'-':>6} {'-':>7} {'-':>7} {'-':>7} {'-':>8} FAIL (Session missing)")
                continue

            # 1. Date parity vs live LeetCode startTime & derive_contest_datetime
            date_ok = True
            if start_ts:
                lc_ist_date = (
                    datetime.datetime.fromtimestamp(start_ts, tz=datetime.timezone.utc)
                    .astimezone(IST_TZ)
                    .date()
                )
                db_date = _parse_session_date(sess.session_date)
                derived_dt = derive_contest_datetime(f"Weekly Contest {c_num}")
                derived_ts = int(derived_dt.replace(tzinfo=datetime.timezone.utc).timestamp()) if derived_dt else None
                if db_date != lc_ist_date or derived_ts != start_ts:
                    date_ok = False
                    total_mismatches += 1
                    sample_mismatches_log.append(
                        f"WC {c_num} date/time mismatch: db={db_date}, lc_ist={lc_ist_date}, derived_ts={derived_ts}, lc_ts={start_ts}"
                    )

            # 2. Q1+Q2+Q3+Q4 == total_contest_solved & duplicate check in DB
            q_err_pub = (
                db.query(func.count(WeeklyPublicResult.id))
                .filter(
                    WeeklyPublicResult.session_id == sess.id,
                    (
                        func.coalesce(WeeklyPublicResult.q1, 0)
                        + func.coalesce(WeeklyPublicResult.q2, 0)
                        + func.coalesce(WeeklyPublicResult.q3, 0)
                        + func.coalesce(WeeklyPublicResult.q4, 0)
                    )
                    != func.coalesce(WeeklyPublicResult.total_contest_solved, 0),
                )
                .scalar()
                or 0
            )
            q_err_virt = (
                db.query(func.count(WeeklyVirtualResult.id))
                .filter(
                    WeeklyVirtualResult.session_id == sess.id,
                    (
                        func.coalesce(WeeklyVirtualResult.q1, 0)
                        + func.coalesce(WeeklyVirtualResult.q2, 0)
                        + func.coalesce(WeeklyVirtualResult.q3, 0)
                        + func.coalesce(WeeklyVirtualResult.q4, 0)
                    )
                    != func.coalesce(WeeklyVirtualResult.total_contest_solved, 0),
                )
                .scalar()
                or 0
            )
            q_errs = q_err_pub + q_err_virt
            total_mismatches += q_errs

            # 3. Canonical API & Fast Summary API Parity
            norm_data = get_normalized_contest_data(sess.id, db=db)
            fast_summary = _get_fast_contest_summary(sess, db, None)
            api_metrics = norm_data["metrics"]
            api_pub = int(api_metrics["officialAttended"])
            api_sum_pub = int(fast_summary.get("publicParticipants") or 0)
            reconcil_ok = norm_data["reconciliation"] == "PASSED"
            summary_ok = (
                api_pub == api_sum_pub
                and int(api_metrics["virtualAttended"]) == int(fast_summary.get("virtualParticipants") or 0)
                and int(api_metrics["totalStudents"]) == int(fast_summary.get("totalStudents") or 0)
            )
            if not reconcil_ok or not summary_ok:
                total_mismatches += 1
                sample_mismatches_log.append(
                    f"WC {c_num} API mismatch: reconcil={norm_data['reconciliation']}, "
                    f"canon=(pub={api_pub}, virt={api_metrics['virtualAttended']}, tot={api_metrics['totalStudents']}), "
                    f"summary=(pub={api_sum_pub}, virt={fast_summary.get('virtualParticipants')}, tot={fast_summary.get('totalStudents')})"
                )

            master_ids = {s.id for s in master_students}
            db_pub_att = (
                db.query(func.count(WeeklyPublicResult.id))
                .filter(
                    WeeklyPublicResult.session_id == sess.id,
                    WeeklyPublicResult.student_id.in_(master_ids),
                    WeeklyPublicResult.participation_status.in_(["PUBLIC", "PUBLIC_ATTENDED", "ATTENDED"]),
                )
                .scalar()
                or 0
            )

            # 4. Student-Level Live LeetCode GraphQL vs DB & Canonical API Parity
            canon_by_sid = {r["student_id"]: r for r in norm_data["rows"]}
            db_pub_by_sid = {
                r.student_id: r
                for r in db.query(WeeklyPublicResult).filter(WeeklyPublicResult.session_id == sess.id).all()
            }
            live_mismatches = 0
            is_published = c_num in published_contests or c_num <= max_published
            q_slugs = set(meta.get("question_slugs") or [])
            win_start = start_ts or 0
            win_end = win_start + int(meta.get("duration") or 5400)

            for st in target_students:
                h_low = (st.username or "").strip().lower()
                if h_low not in live_by_handle or live_by_handle[h_low] is None:
                    continue
                wpr = db_pub_by_sid.get(st.id)
                api_row = canon_by_sid.get(st.id)

                if is_published:
                    entry = history_index_by_handle.get(h_low, {}).get(c_num)
                    lc_att = bool(entry and entry.get("attended") is True)
                    db_att = bool(wpr and (wpr.participation_status or "").upper() in ("PUBLIC", "PUBLIC_ATTENDED", "ATTENDED"))
                    api_status = api_row.get("status") if api_row else None
                    api_att = bool(api_status == "PUBLIC")
                    is_expected_dup_quarantine = (h_low in duplicate_handles and api_status == "DATA_ERROR")

                    if lc_att != db_att or (lc_att != api_att and not is_expected_dup_quarantine):
                        live_mismatches += 1
                        sample_mismatches_log.append(
                            f"WC {c_num} @{st.username} ({st.reg_no}): attendance mismatch lc={lc_att}, db={getattr(wpr, 'participation_status', None)}, api={api_status}"
                        )
                        continue

                    if lc_att and entry:
                        lc_solved = int(entry.get("problemsSolved") or 0)
                        lc_rank = int(entry["ranking"]) if entry.get("ranking") is not None else None
                        lc_rating = round(float(entry["rating"]), 1) if entry.get("rating") is not None else None

                        db_solved = int(getattr(wpr, "total_contest_solved", 0) or 0)
                        api_solved_raw = api_row.get("total_solved") if api_row else None
                        api_solved = int(api_solved_raw) if api_solved_raw not in (None, "—", "") else 0

                        db_rank = getattr(wpr, "contest_rank", None)
                        api_rank = api_row.get("contest_rank") if api_row else None
                        api_rank_int = int(api_rank) if api_rank not in (None, "—", "") else None

                        db_rating = round(float(wpr.contest_rating), 1) if (wpr and wpr.contest_rating is not None) else None

                        rank_mismatch = (lc_rank or 0) > 0 and (db_rank != lc_rank or (not is_expected_dup_quarantine and api_rank_int != lc_rank))
                        rating_mismatch = lc_rating is not None and (db_rating is None or abs(db_rating - lc_rating) > 0.2)
                        if db_solved != lc_solved or (not is_expected_dup_quarantine and api_solved != lc_solved) or rank_mismatch or rating_mismatch:
                            live_mismatches += 1
                            sample_mismatches_log.append(
                                f"WC {c_num} @{st.username}: lc=(s={lc_solved},rk={lc_rank},rt={lc_rating}) "
                                f"db=(s={db_solved},rk={db_rank},rt={db_rating}) "
                                f"api=(s={api_solved},rk={api_rank_int})"
                            )
                else:
                    # Latest contest before official rating history exists (e.g. WC 532)
                    recent_acs = recent_acs_by_handle.get(h_low, [])
                    if q_slugs and win_start > 0 and recent_acs:
                        oldest_ts = min(int(ac.get("timestamp") or 0) for ac in recent_acs)
                        # Only definitive if user's last-20 AC window still reaches back to contest start
                        if oldest_ts <= win_end:
                            solved_in_win = {
                                ac.get("titleSlug")
                                for ac in recent_acs
                                if ac.get("titleSlug") in q_slugs
                                and win_start <= int(ac.get("timestamp") or 0) <= win_end
                            }
                            if solved_in_win:
                                db_solved = int(getattr(wpr, "total_contest_solved", 0) or 0)
                                db_att = bool(wpr and (wpr.participation_status or "").upper() in ("PUBLIC", "PUBLIC_ATTENDED", "ATTENDED"))
                                if not db_att or db_solved < len(solved_in_win):
                                    live_mismatches += 1
                                    sample_mismatches_log.append(
                                        f"WC {c_num} @{st.username}: window ACs show {len(solved_in_win)} solved, "
                                        f"db=(att={db_att}, solved={db_solved})"
                                    )

            total_mismatches += live_mismatches
            status_label = "PASS" if (date_ok and q_errs == 0 and reconcil_ok and summary_ok and live_mismatches == 0) else "MISMATCH"
            print(
                f"WC {c_num:<7} {('OK' if date_ok else 'DRIFT'):<11} {db_pub_att:>6} {api_pub:>7} {api_sum_pub:>7} {q_errs:>7} {live_mismatches:>8} {status_label}"
            )

        print("-" * 88)
        if sample_mismatches_log:
            print(f"Sample Mismatches (first {min(30, len(sample_mismatches_log))} of {len(sample_mismatches_log)}):")
            for line in sample_mismatches_log[:30]:
                print("  -", line)
            print("-" * 88)

        if total_mismatches == 0:
            print(f"RESULT: 100% PARITY VERIFIED across Weekly Contests {min_contest}-{max_contest}!")
            return 0
        print(f"RESULT: Found {total_mismatches} discrepancy(ies) across Weekly Contests {min_contest}-{max_contest}.")
        return 1
    finally:
        db.close()


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify & optionally reconcile Weekly Contests 510-532 against live LeetCode GraphQL")
    parser.add_argument("--min-contest", type=int, default=510)
    parser.add_argument("--max-contest", type=int, default=532)
    parser.add_argument("--all-students", action="store_true", help="Check/reconcile every active non-test student in DB")
    parser.add_argument("--handles", type=str, default=None, help="Comma-separated LeetCode handles to check")
    parser.add_argument("--sample", type=int, default=15, help="Sample size when --all-students is omitted")
    parser.add_argument("--concurrency", type=int, default=15)
    parser.add_argument("--reconcile", action="store_true", help="Repair DB mismatches from live LeetCode & recalculate summaries")
    parser.add_argument("--cleanup-test-sessions", action="store_true", help="When used with --reconcile, remove *test* WeeklySession rows")
    args = parser.parse_args()

    return asyncio.run(
        run_audit_and_reconcile(
            min_contest=args.min_contest,
            max_contest=args.max_contest,
            all_students=args.all_students,
            handles_csv=args.handles,
            sample_limit=args.sample,
            concurrency=args.concurrency,
            reconcile=args.reconcile,
            cleanup_test_sessions=args.cleanup_test_sessions,
        )
    )


if __name__ == "__main__":
    raise SystemExit(main())
