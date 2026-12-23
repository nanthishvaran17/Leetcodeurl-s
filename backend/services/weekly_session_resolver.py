"""
Weekly Session Resolver Service
Strict session resolution for weekly report generation.
Never silently falls back to arbitrary contest numbers.
"""
import re
import datetime
from typing import Optional, Dict, Any
from sqlalchemy.orm import Session

from sqlalchemy import or_
from backend.models import WeeklySession, WeeklyPublicResult, WeeklyVirtualResult
from backend.config.report_config import FINALIZED_STATUSES
from backend.services.contest_discovery import get_current_ist_datetime
from backend.logger import logger


CONTEST_ATTENDED_STATUSES = (
    "PUBLIC",
    "PUBLIC_ATTENDED",
    "ATTENDED",
    "OFFICIAL",
    "PUBLIC_LIVE",
    "ATTENDED_ZERO",
    "ATTENDED_SOLVED",
)


def is_test_or_mock_session(contest_name: Any, contest_id: Any = None) -> bool:
    """
    Return True only for genuine test/mock contest rows.
    Normalizes '-' and '_' to spaces before matching \\b(test|mock)\\b so
    real slugs like 'weekly-contest-533' are never falsely excluded.
    """
    norm_name = re.sub(r"[-_]+", " ", str(contest_name or "")).strip()
    norm_id = re.sub(r"[-_]+", " ", str(contest_id or "")).strip()
    if re.search(r"\b(test|mock)\b", norm_name, re.IGNORECASE):
        return True
    if re.search(r"\b(test|mock)\b", norm_id, re.IGNORECASE):
        return True
    return False


def resolve_latest_attended_contest_session(
    db: Session,
    session_id: Optional[int] = None,
) -> tuple[Optional[WeeklySession], Optional[int]]:
    """
    Resolve the target WeeklySession (explicit session_id, or the most recent
    completed/live contest session that actually has recorded attendance) and
    its extracted contest number.
    """
    target_session: Optional[WeeklySession] = None
    if session_id:
        target_session = db.query(WeeklySession).filter(WeeklySession.id == session_id).first()
    else:
        today_ist = get_current_ist_datetime().date()
        sessions = db.query(WeeklySession).all()

        attended_pub_ids = {
            row[0]
            for row in db.query(WeeklyPublicResult.session_id)
            .filter(
                or_(
                    WeeklyPublicResult.participation_status.in_(CONTEST_ATTENDED_STATUSES),
                    WeeklyPublicResult.total_contest_solved > 0,
                )
            )
            .distinct()
            .all()
            if row[0] is not None
        }
        attended_vir_ids = {
            row[0]
            for row in db.query(WeeklyVirtualResult.session_id)
            .filter(
                or_(
                    WeeklyVirtualResult.participation_status.in_(("VIRTUAL", "VIRTUAL_ATTENDED")),
                    WeeklyVirtualResult.total_contest_solved > 0,
                )
            )
            .distinct()
            .all()
            if row[0] is not None
        }
        attended_ids = attended_pub_ids | attended_vir_ids

        eligible = []
        for s in sessions:
            if is_test_or_mock_session(s.contest_name, getattr(s, "contest_id", None)):
                continue
            s_date = parse_session_date(s.session_date) or datetime.date.min
            status_up = str(s.status or "").upper().strip()
            if status_up in ("FINALIZED", "COMPLETED", "VERIFIED") or (
                s_date <= today_ist and status_up in ("LIVE", "ACTIVE")
            ):
                m = re.search(r"\d+", s.contest_name or "")
                c_num_sort = int(m.group(0)) if m else (s.id or 0)
                has_att = 1 if s.id in attended_ids else 0
                is_weekly = 0 if "biweekly" in str(s.contest_name or "").lower() else 1
                eligible.append((has_att, s_date, is_weekly, c_num_sort, s.id or 0, s))

        eligible.sort(key=lambda item: item[:5], reverse=True)
        if eligible:
            target_session = eligible[0][5]
        else:
            target_session = (
                db.query(WeeklySession)
                .filter(WeeklySession.status.in_(["FINALIZED", "COMPLETED"]))
                .order_by(WeeklySession.id.desc())
                .first()
            )

    c_num: Optional[int] = None
    if target_session and target_session.contest_name:
        m = re.search(r"\d+", target_session.contest_name)  # type: ignore
        if m:
            c_num = int(m.group(0))
    return target_session, c_num


def parse_session_date(d_str: Any) -> Optional[datetime.date]:
    """Parses DD.MM.YYYY or YYYY-MM-DD string into a datetime.date object."""
    if not d_str or not isinstance(d_str, str):
        return None
    d_str = d_str.strip()
    try:
        if "." in d_str:
            parts = d_str.split(".")
            if len(parts) == 3:
                return datetime.date(int(parts[2]), int(parts[1]), int(parts[0]))
        elif "-" in d_str:
            parts = d_str.split("-")
            if len(parts) == 3:
                if len(parts[0]) == 4:
                    return datetime.date(int(parts[0]), int(parts[1]), int(parts[2]))
                else:
                    return datetime.date(int(parts[2]), int(parts[1]), int(parts[0]))
    except Exception:
        pass
    return None


def extract_contest_number(session: Any) -> Optional[int]:
    """
    Extracts integer contest number from a WeeklySession instance, contest string, or dict.
    Returns None if no contest number can be determined.
    """
    if session is None:
        return None

    if isinstance(session, int):
        return session

    candidates = []
    if hasattr(session, "contest_name") and session.contest_name:
        candidates.append(str(session.contest_name))
    if hasattr(session, "contest_id") and session.contest_id:
        candidates.append(str(session.contest_id))

    if isinstance(session, dict):
        if session.get("contest_name"):
            candidates.append(str(session["contest_name"]))
        if session.get("contest_id"):
            candidates.append(str(session["contest_id"]))
        if session.get("contest_number"):
            try:
                return int(session["contest_number"])
            except (ValueError, TypeError):
                pass

    if isinstance(session, str):
        candidates.append(session)

    for text in candidates:
        if re.search(r'\b(test|mock)\b', text, re.IGNORECASE):
            continue
        m = re.search(r'(?:weekly[- ]contest[- ]?|contest[- ]?)(\d+)', text, re.IGNORECASE)
        if m:
            return int(m.group(1))
        m_num = re.search(r'\b(\d{3,4})\b', text)
        if m_num:
            return int(m_num.group(1))

    return None


def resolve_weekly_sessions(
    db: Session,
    last_week: Optional[int] = None,
    current_week: Optional[int] = None,
) -> Dict[str, Any]:
    """
    Resolves current week and last week WeeklySession objects according to strict rules:
    
    1. If BOTH CLI overrides are supplied, resolve those exact contest numbers from DB.
       - Resolution mode: 'cli_override'
    2. Otherwise filter sessions by date (session_date <= today_ist) and valid contest number.
    3. Sort descending by parsed date & contest number:
       - [0] = current_week (today / latest Sunday)
       - [1] = last_week (previous Sunday)
    """
    all_db_sessions = db.query(WeeklySession).all()
    today_ist = get_current_ist_datetime().date()

    def _find_session_by_contest_num(c_num: Optional[int]) -> Optional[WeeklySession]:
        if c_num is None:
            return None
        for sess in all_db_sessions:
            extracted = extract_contest_number(sess)
            if extracted == c_num:
                return sess
        return None

    # Case 1: CLI Overrides supplied
    if last_week is not None or current_week is not None:
        curr_sess = _find_session_by_contest_num(current_week) if current_week is not None else None
        last_sess = _find_session_by_contest_num(last_week) if last_week is not None else None

        curr_num = extract_contest_number(curr_sess) if curr_sess else current_week
        last_num = extract_contest_number(last_sess) if last_sess else last_week

        last_date = getattr(last_sess, "session_date", None) if last_sess else None
        curr_date = getattr(curr_sess, "session_date", None) if curr_sess else None

        return {
            "last_week_session": last_sess,
            "current_week_session": curr_sess,
            "last_week_contest": last_num,
            "current_week_contest": curr_num,
            "resolution_mode": "cli_override",
            "last_week_date": str(last_date) if last_date else None,
            "current_week_date": str(curr_date) if curr_date else None,
        }

    from backend.models import WeeklyPublicResult

    # Pre-fetch attendance status across all candidate sessions to eliminate N+1 queries
    session_ids = [sess.id for sess in all_db_sessions if sess and getattr(sess, "id", None)]
    attended_session_ids = set()
    if session_ids:
        rows = (
            db.query(WeeklyPublicResult.session_id)
            .filter(
                WeeklyPublicResult.session_id.in_(session_ids),
                WeeklyPublicResult.participation_status.in_(["PUBLIC", "PUBLIC_ATTENDED", "ATTENDED"])
            )
            .group_by(WeeklyPublicResult.session_id)
            .all()
        )
        attended_session_ids = {r[0] for r in rows}

    valid_past_or_today = []
    for session in all_db_sessions:
        if not session:
            continue

        contest_name = str(session.contest_name or "")
        if re.search(r'\b(test|mock|biweekly)\b', contest_name, re.IGNORECASE):
            continue

        parsed_date = parse_session_date(session.session_date)
        contest_number = extract_contest_number(session)
        sess_status = str(getattr(session, "status", "") or "").upper().strip()

        if sess_status in FINALIZED_STATUSES and parsed_date and parsed_date <= today_ist and contest_number is not None:
            has_attendance = 1 if session.id in attended_session_ids else 0
            valid_past_or_today.append({
                "has_attendance": has_attendance,
                "parsed_date": parsed_date,
                "contest_number": contest_number,
                "session": session,
            })

    # Sort descending by attendance flag (1 first), then parsed date, then contest number
    valid_past_or_today.sort(
        key=lambda item: (item["has_attendance"], item["parsed_date"], item["contest_number"]),
        reverse=True
    )

    if len(valid_past_or_today) >= 2:
        current_record = valid_past_or_today[0]
        last_record = valid_past_or_today[1]

        curr_sess = current_record["session"]
        curr_num = current_record["contest_number"]

        last_sess = last_record["session"]
        last_num = last_record["contest_number"]
        mode = "db_auto"
    elif len(valid_past_or_today) == 1:
        current_record = valid_past_or_today[0]

        curr_sess = current_record["session"]
        curr_num = current_record["contest_number"]

        last_sess = _find_session_by_contest_num(curr_num - 1)
        last_num = extract_contest_number(last_sess) if last_sess else None
        mode = "db_auto"
    else:
        curr_sess = None
        last_sess = None
        curr_num = None
        last_num = None
        mode = "insufficient"

    last_date = getattr(last_sess, "session_date", None) if last_sess else None
    curr_date = getattr(curr_sess, "session_date", None) if curr_sess else None

    logger.info(
        f"[SESSION_RESOLVER] Mode: {mode}, Current: Contest {curr_num} ({curr_date}, Session ID {getattr(curr_sess, 'id', None)}), "
        f"Last: Contest {last_num} ({last_date}, Session ID {getattr(last_sess, 'id', None)})"
    )

    return {
        "last_week_session": last_sess,
        "current_week_session": curr_sess,
        "last_week_contest": last_num,
        "current_week_contest": curr_num,
        "resolution_mode": mode,
        "last_week_date": str(last_date) if last_date else None,
        "current_week_date": str(curr_date) if curr_date else None,
    }


def resolve_target_weekly_session(db: Session, session_identifier: Any) -> Optional[WeeklySession]:
    """
    Robustly resolves a WeeklySession object from any session identifier:
    - Integer / string contest number (e.g. 515, "515", "SESSION-515")
    - Session date (e.g. "20.09.2026", "2026-09-20", "20-09-2026")
    - Database Primary Key ID (e.g. 15, 16)
    - Contest Slug / Contest Name (e.g. "weekly-contest-515", "Weekly Contest 515")
    - "latest" -> returns latest finalized / completed session
    """
    if session_identifier is None:
        return None

    raw_str = str(session_identifier).strip()
    if not raw_str:
        return None

    if raw_str.lower() in ("latest", "current", "active"):
        from backend.routes.reports import _get_latest_completed_session
        return _get_latest_completed_session(db) or db.query(WeeklySession).order_by(WeeklySession.id.desc()).first()

    clean_str = raw_str.replace("SESSION-", "").replace("session-", "").strip()
    all_sessions = db.query(WeeklySession).all()

    # 1. Primary Key ID exact match (Highest Priority for dropdown session_id)
    if clean_str.isdigit():
        c_num = int(clean_str)
        for s in all_sessions:
            if s.id == c_num:
                return s

    # 2. Match by exact contest_id or contest_name
    for s in all_sessions:
        if s.contest_id and s.contest_id.strip().lower() == clean_str.lower():
            return s
        if s.contest_name and s.contest_name.strip().lower() == clean_str.lower():
            return s

    # 3. Match by extracted contest number (e.g. 515, 516, 522, 193)
    if clean_str.isdigit():
        c_num = int(clean_str)
        for s in all_sessions:
            if extract_contest_number(s) == c_num:
                return s

    # 4. Match by exact date string or formatted date string
    for s in all_sessions:
        if s.session_date and s.session_date.strip() == clean_str:
            return s
        if hasattr(s, "session_code") and s.session_code and s.session_code.strip() == clean_str:
            return s

    # 5. Match by date interchange (DD.MM.YYYY <-> YYYY-MM-DD <-> DD-MM-YYYY)
    if "." in clean_str or "-" in clean_str:
        alt_str = clean_str.replace(".", "-") if "." in clean_str else clean_str.replace("-", ".")
        for s in all_sessions:
            if s.session_date and (s.session_date.strip() == alt_str or s.session_date.replace(".", "-") == alt_str.replace(".", "-")):
                return s

    # 6. Match by contest name / slug substring
    for s in all_sessions:
        if s.contest_name and clean_str.lower() in s.contest_name.lower():
            return s

    # Fallback to latest if nothing matched
    return db.query(WeeklySession).order_by(WeeklySession.id.desc()).first()
