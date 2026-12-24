import datetime
import zoneinfo
from typing import Dict, Any

IST_TZ = zoneinfo.ZoneInfo("Asia/Kolkata")

def get_current_ist_datetime() -> datetime.datetime:
    """Returns current datetime in Asia/Kolkata (IST)."""
    return datetime.datetime.now(IST_TZ)

def get_most_recent_sunday_date(target_dt: datetime.datetime = None) -> datetime.date:  # type: ignore
    """
    Returns the date of the current/most recent Sunday in IST.
    If today is Sunday, returns today.
    """
    if target_dt is None:
        target_dt = get_current_ist_datetime()
    
    # Python weekday(): Monday=0, ..., Sunday=6
    days_since_sunday = (target_dt.weekday() + 1) % 7
    sunday_dt = target_dt - datetime.timedelta(days=days_since_sunday)
    return sunday_dt.date()

def get_immediately_previous_sunday_date(now_ist: datetime.datetime = None) -> datetime.date:  # type: ignore
    """
    Calculates the date of the immediately previous Sunday in IST.
    If today is Tuesday 25-Aug-2026, returns 23-Aug-2026.
    If today is Sunday 23-Aug-2026 before 09:30 AM IST, returns 16-Aug-2026.
    If today is Sunday 23-Aug-2026 after 09:30 AM IST, returns 23-Aug-2026.
    """
    if now_ist is None:
        now_ist = get_current_ist_datetime()
    
    weekday = now_ist.weekday() # Monday=0, ..., Sunday=6
    if weekday == 6: # Sunday
        cutoff = now_ist.replace(hour=9, minute=30, second=0, microsecond=0)
        if now_ist < cutoff:
            return (now_ist - datetime.timedelta(days=7)).date()
        else:
            return now_ist.date()
    else:
        days_since_sunday = (weekday + 1)
        return (now_ist - datetime.timedelta(days=days_since_sunday)).date()

def get_upcoming_sunday_date(target_dt: datetime.datetime = None) -> datetime.date:  # type: ignore
    """
    Returns the date of the next upcoming Sunday in IST.
    If today is Sunday and before 09:30 AM IST, returns today.
    Otherwise returns the next Sunday.
    """
    if target_dt is None:
        target_dt = get_current_ist_datetime()
    
    weekday = target_dt.weekday() # Monday=0 ... Sunday=6
    if weekday == 6: # Sunday
        cutoff = target_dt.replace(hour=9, minute=30, second=0, microsecond=0)
        if target_dt <= cutoff:
            return target_dt.date()
        else:
            return (target_dt + datetime.timedelta(days=7)).date()
    else:
        days_until_sunday = (6 - weekday)
        return (target_dt + datetime.timedelta(days=days_until_sunday)).date()

def calculate_contest_number(contest_date: datetime.date) -> int:
    """
    Calculates Weekly Contest number dynamically based on contest date in IST.
    Authoritative reference: Contest 514 on 2026-08-09.
    """
    ref_date = datetime.date(2026, 8, 9)
    ref_contest = 514
    weeks_diff = (contest_date - ref_date).days // 7
    return ref_contest + weeks_diff

def calculate_contest_status(contest_date: datetime.date, current_dt: datetime.datetime = None, contest_type: str = "weekly") -> str:  # type: ignore
    """
    Determines contest status dynamically using Asia/Kolkata timezone.
    Contest windows:
    - Weekly (Sunday): 08:00 AM IST – 09:30 AM IST
    - Biweekly (Saturday): 08:00 PM IST – 09:30 PM IST (20:00 – 21:30)
    Rules:
    - Before window on contest date -> SCHEDULED
    - Within window on contest date -> LIVE
    - After window on contest date -> FINALIZED
    """
    if current_dt is None:
        current_dt = get_current_ist_datetime()
    
    # Ensure current_dt is localized in IST
    if current_dt.tzinfo is None:
        current_dt = current_dt.replace(tzinfo=IST_TZ)
    else:
        current_dt = current_dt.astimezone(IST_TZ)

    is_biweekly = str(contest_type or "weekly").strip().lower() == "biweekly"
    start_time_obj = datetime.time(20, 0, 0) if is_biweekly else datetime.time(8, 0, 0)
    end_time_obj = datetime.time(21, 30, 0) if is_biweekly else datetime.time(9, 30, 0)

    start_dt = datetime.datetime.combine(contest_date, start_time_obj, tzinfo=IST_TZ)
    end_dt = datetime.datetime.combine(contest_date, end_time_obj, tzinfo=IST_TZ)

    if current_dt < start_dt:
        return "SCHEDULED"
    elif start_dt <= current_dt <= end_dt:
        return "LIVE"
    else:
        return "FINALIZED"

import threading
import time
import urllib.request
import json
from backend.logger import logger

LEETCODE_TOP_CONTESTS_QUERY = """
query topTwoContests {
  topTwoContests {
    title
    titleSlug
    startTime
    duration
  }
}
"""

_top_contests_cache = None
_top_contests_cached_at = 0.0
_CACHE_TTL_SUCCESS = 600.0  # 10 minutes cache on success
_CACHE_TTL_FAILURE = 120.0  # 2 minutes cache on network failure
_top_contests_refresh_lock = threading.Lock()
_top_contests_refreshing = False
_questions_refresh_lock = threading.Lock()
_questions_refreshing: set = set()


def _fetch_leetcode_top_contests_sync() -> list:
    global _top_contests_cache, _top_contests_cached_at, _top_contests_refreshing
    now = time.time()
    try:
        req = urllib.request.Request(
            "https://leetcode.com/graphql",
            data=json.dumps({"query": LEETCODE_TOP_CONTESTS_QUERY}).encode('utf-8'),
            headers={
                "Content-Type": "application/json",
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
                "Accept": "*/*"
            },
            method="POST"
        )
        with urllib.request.urlopen(req, timeout=2.5) as resp:
            data = json.loads(resp.read().decode('utf-8'))
            contests = data.get("data", {}).get("topTwoContests", [])
            _top_contests_cache = contests
            _top_contests_cached_at = time.time()
            return _top_contests_cache
    except Exception as e:
        logger.warning(f"[CONTEST_DISCOVERY] Live LeetCode GraphQL query failed: {e}. Falling back to date arithmetic.")
        if _top_contests_cache is None:
            _top_contests_cache = []
        _top_contests_cached_at = now
        return _top_contests_cache or []
    finally:
        with _top_contests_refresh_lock:
            _top_contests_refreshing = False


def _trigger_top_contests_background_refresh() -> None:
    global _top_contests_refreshing
    with _top_contests_refresh_lock:
        if _top_contests_refreshing:
            return
        _top_contests_refreshing = True
    threading.Thread(target=_fetch_leetcode_top_contests_sync, daemon=True).start()


def _get_leetcode_top_contests(allow_live_network: bool = True) -> list:
    global _top_contests_cache, _top_contests_cached_at
    now = time.time()
    if _top_contests_cache is not None:
        ttl = _CACHE_TTL_SUCCESS if _top_contests_cache else _CACHE_TTL_FAILURE
        if now - _top_contests_cached_at < ttl:
            return _top_contests_cache

    if not allow_live_network:
        _trigger_top_contests_background_refresh()
        return _top_contests_cache or []

    return _fetch_leetcode_top_contests_sync()


def fetch_leetcode_live_contest_info(target_contest_num: int = None, allow_live_network: bool = True, contest_type: str = "weekly") -> Dict[str, Any]:  # type: ignore
    """
    Attempts to fetch live contest metadata directly from LeetCode GraphQL API.
    Uses global top-contests TTL caching (10 mins) to prevent repetitive network requests.
    Returns metadata dict if successful, or empty dict on failure.
    """
    contests = _get_leetcode_top_contests(allow_live_network=allow_live_network)
    is_biweekly = str(contest_type or "weekly").strip().lower() == "biweekly"
    prefix = "Biweekly Contest" if is_biweekly else "Weekly Contest"
    for c in contests:
        title = c.get("title", "")
        if target_contest_num:
            if f"{prefix} {target_contest_num}" == title or f"{prefix} {target_contest_num}" in title:
                return c
        elif is_biweekly and "Biweekly Contest" in title:
            return c
        elif not is_biweekly and "Weekly Contest" in title and "Biweekly" not in title:
            return c
    return {}

_contest_questions_cache = {}


def _fetch_leetcode_contest_questions_sync(title_slug: str) -> list:
    global _contest_questions_cache
    now = time.time()
    query = """
    query getContest($titleSlug: String!) {
      contest(titleSlug: $titleSlug) {
        questions {
          credit
          title
          titleSlug
        }
      }
    }
    """
    try:
        req = urllib.request.Request(
            "https://leetcode.com/graphql",
            data=json.dumps({"query": query, "variables": {"titleSlug": title_slug}}).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
                "Accept": "*/*"
            },
            method="POST"
        )
        with urllib.request.urlopen(req, timeout=3.0) as resp:
            data = json.loads(resp.read().decode('utf-8'))
            qs = data.get("data", {}).get("contest", {}).get("questions", [])
            if qs:
                _contest_questions_cache[title_slug] = (qs, time.time())
            return qs
    except Exception as e:
        logger.warning(f"[CONTEST_DISCOVERY] Live LeetCode questions fetch failed for {title_slug}: {e}")
        _contest_questions_cache[title_slug] = ([], now)
        return []
    finally:
        with _questions_refresh_lock:
            _questions_refreshing.discard(title_slug)


def fetch_leetcode_contest_questions(title_slug: str, allow_live_network: bool = True) -> list:
    """
    Fetches real problem titles and scores for a specific contest from Leetcode GraphQL.
    Uses memory caching with 15-minute TTL to prevent blocking HTTP endpoints.
    """
    global _contest_questions_cache
    now = time.time()
    cached_entry = _contest_questions_cache.get(title_slug)
    if cached_entry is not None:
        cached_data, cached_at = cached_entry
        if now - cached_at < 900.0:
            return cached_data

    if not allow_live_network:
        with _questions_refresh_lock:
            if title_slug not in _questions_refreshing:
                _questions_refreshing.add(title_slug)
                threading.Thread(
                    target=_fetch_leetcode_contest_questions_sync,
                    args=(title_slug,),
                    daemon=True,
                ).start()
        return cached_entry[0] if cached_entry else []

    return _fetch_leetcode_contest_questions_sync(title_slug)

BIWEEKLY_REF_DATE = datetime.date(2026, 8, 29)
BIWEEKLY_REF_NUM = 190


def is_biweekly_contest_saturday(target_date: datetime.date) -> bool:
    """
    Returns True if target_date is an official LeetCode Biweekly Contest Saturday (IST).
    Authoritative reference: Biweekly Contest 190 on 2026-08-29 (every 14 days).
    """
    if not isinstance(target_date, datetime.date):
        return False
    return target_date.weekday() == 5 and ((target_date - BIWEEKLY_REF_DATE).days % 14 == 0)


def calculate_biweekly_contest_number(contest_date: datetime.date) -> int:
    """
    Calculates Biweekly Contest number dynamically based on contest date in IST.
    Authoritative reference: Biweekly Contest 190 on 2026-08-29.
    """
    days_diff = (contest_date - BIWEEKLY_REF_DATE).days
    fortnights_diff = days_diff // 14
    return BIWEEKLY_REF_NUM + fortnights_diff


def get_most_recent_saturday_date(target_dt: datetime.datetime = None) -> datetime.date:  # type: ignore
    """
    Returns the date of the current/most recent Saturday in IST.
    """
    if target_dt is None:
        target_dt = get_current_ist_datetime()
    
    # Python weekday(): Monday=0, ..., Saturday=5, Sunday=6
    days_since_saturday = (target_dt.weekday() - 5) % 7
    saturday_dt = target_dt - datetime.timedelta(days=days_since_saturday)
    return saturday_dt.date()


def get_most_recent_biweekly_saturday_date(target_dt: datetime.datetime = None) -> datetime.date:  # type: ignore
    """
    Returns the date of the current/most recent official LeetCode Biweekly Contest Saturday in IST.
    If the most recent Saturday is an off-week (no Biweekly contest), steps back 7 days
    to the true Biweekly Saturday (e.g., 2026-12-26 -> 2026-12-19 for Biweekly 198).
    """
    sat = get_most_recent_saturday_date(target_dt)
    offset = (sat - BIWEEKLY_REF_DATE).days % 14
    return sat - datetime.timedelta(days=offset)


def discover_biweekly_contest_metadata(target_date: datetime.date = None, override_contest_num: int = None, allow_live_network: bool = True) -> Dict[str, Any]:  # type: ignore
    """
    Dynamic LeetCode Biweekly Contest Discovery Engine.
    Discovers contest ID, title, date, start time (20:00 IST), end time (21:30 IST), and problem list.
    """
    if target_date is None:
        target_date = get_most_recent_biweekly_saturday_date()
    elif override_contest_num is None and not is_biweekly_contest_saturday(target_date):
        offset = (target_date - BIWEEKLY_REF_DATE).days % 14
        target_date = target_date - datetime.timedelta(days=offset)

    date_str = target_date.strftime("%Y-%m-%d")
    formatted_date = target_date.strftime("%d.%m.%Y")
    session_code = f"BIWEEK-{date_str}"

    start_dt = datetime.datetime.combine(target_date, datetime.time(20, 0, 0), tzinfo=IST_TZ)
    end_dt = datetime.datetime.combine(target_date, datetime.time(21, 30, 0), tzinfo=IST_TZ)

    discovery_source = "CALCULATED_DATE_ARITHMETIC"

    if override_contest_num:
        contest_num = override_contest_num
        discovery_source = "EXPLICIT_OVERRIDE"
    else:
        contest_num = calculate_biweekly_contest_number(target_date)
        live_info = fetch_leetcode_live_contest_info(contest_num, allow_live_network=allow_live_network, contest_type="biweekly")
        if live_info:
            discovery_source = "LEETCODE_API_DISCOVERED"

    contest_id = f"biweekly-contest-{contest_num}"
    contest_name = f"Biweekly Contest {contest_num}"
    status = calculate_contest_status(target_date, contest_type="biweekly")

    raw_questions = fetch_leetcode_contest_questions(contest_id, allow_live_network=allow_live_network)
    if raw_questions and len(raw_questions) >= 4:
        problems = [
            {"problem_index": 1, "title": raw_questions[0].get("title", "Q1 (Easy)"), "difficulty": "Easy", "max_score": raw_questions[0].get("credit", 3)},
            {"problem_index": 2, "title": raw_questions[1].get("title", "Q2 (Medium)"), "difficulty": "Medium", "max_score": raw_questions[1].get("credit", 4)},
            {"problem_index": 3, "title": raw_questions[2].get("title", "Q3 (Medium/Hard)"), "difficulty": "Medium", "max_score": raw_questions[2].get("credit", 5)},
            {"problem_index": 4, "title": raw_questions[3].get("title", "Q4 (Hard)"), "difficulty": "Hard", "max_score": raw_questions[3].get("credit", 6)}
        ]
        discovery_source = "CALCULATED_DATE_ARITHMETIC_WITH_LIVE_QUESTIONS"
    else:
        problems = [
            {"problem_index": 1, "title": "Q1 (Easy)", "difficulty": "Easy", "max_score": 3},
            {"problem_index": 2, "title": "Q2 (Medium)", "difficulty": "Medium", "max_score": 4},
            {"problem_index": 3, "title": "Q3 (Medium/Hard)", "difficulty": "Medium", "max_score": 5},
            {"problem_index": 4, "title": "Q4 (Hard)", "difficulty": "Hard", "max_score": 6}
        ]

    return {
        "session_code": session_code,
        "contest_id": contest_id,
        "contest_name": contest_name,
        "contest_number": contest_num,
        "session_date": formatted_date,
        "raw_date": date_str,
        "status": status,
        "discovery_source": discovery_source,
        "start_time_ist": "08:00 PM IST",
        "end_time_ist": "09:30 PM IST",
        "start_iso": start_dt.isoformat(),
        "end_iso": end_dt.isoformat(),
        "start_epoch_ms": int(start_dt.timestamp() * 1000),
        "end_epoch_ms": int(end_dt.timestamp() * 1000),
        "problems": problems
    }

def discover_contest_metadata(target_date: datetime.date = None, override_contest_num: int = None, contest_type: str = "weekly", allow_live_network: bool = True) -> Dict[str, Any]:  # type: ignore
    """
    Dynamic LeetCode Contest Discovery Engine (Supports both Weekly and Biweekly contests).
    Discovers contest ID, title, date, start time, end time, and dynamic problem list.
    Evaluates real-time contest status (SCHEDULED, LIVE, FINALIZED) dynamically based on Asia/Kolkata IST.
    """
    if contest_type.lower() == "biweekly":
        return discover_biweekly_contest_metadata(
            target_date=target_date,
            override_contest_num=override_contest_num,
            allow_live_network=allow_live_network,
        )

    if target_date is None:
        target_date = get_most_recent_sunday_date()

    date_str = target_date.strftime("%Y-%m-%d")
    formatted_date = target_date.strftime("%d.%m.%Y")
    session_code = f"WEEK-{date_str}"

    start_dt = datetime.datetime.combine(target_date, datetime.time(8, 0, 0), tzinfo=IST_TZ)
    end_dt = datetime.datetime.combine(target_date, datetime.time(9, 30, 0), tzinfo=IST_TZ)

    discovery_source = "CALCULATED_DATE_ARITHMETIC"

    if override_contest_num:
        contest_num = override_contest_num
        discovery_source = "EXPLICIT_OVERRIDE"
    else:
        contest_num = calculate_contest_number(target_date)
        # Attempt live API discovery cross-check
        live_info = fetch_leetcode_live_contest_info(contest_num, allow_live_network=allow_live_network)
        if live_info:
            discovery_source = "LEETCODE_API_DISCOVERED"
            logger.info(f"[CONTEST_DISCOVERY] Successfully verified contest via LeetCode GraphQL API: {live_info.get('title')}")

    contest_id = f"weekly-contest-{contest_num}"
    contest_name = f"Weekly Contest {contest_num}"
    status = calculate_contest_status(target_date)

    raw_questions = fetch_leetcode_contest_questions(contest_id, allow_live_network=allow_live_network)
    if raw_questions and len(raw_questions) >= 4:
        problems = [
            {"problem_index": 1, "title": raw_questions[0].get("title", "Q1 (Easy)"), "difficulty": "Easy", "max_score": raw_questions[0].get("credit", 3)},
            {"problem_index": 2, "title": raw_questions[1].get("title", "Q2 (Medium)"), "difficulty": "Medium", "max_score": raw_questions[1].get("credit", 4)},
            {"problem_index": 3, "title": raw_questions[2].get("title", "Q3 (Medium/Hard)"), "difficulty": "Medium", "max_score": raw_questions[2].get("credit", 5)},
            {"problem_index": 4, "title": raw_questions[3].get("title", "Q4 (Hard)"), "difficulty": "Hard", "max_score": raw_questions[3].get("credit", 6)}
        ]
        if discovery_source == "CALCULATED_DATE_ARITHMETIC":
            discovery_source = "CALCULATED_DATE_ARITHMETIC_WITH_LIVE_QUESTIONS"
    else:
        problems = [
            {"problem_index": 1, "title": "Q1 (Easy)", "difficulty": "Easy", "max_score": 3},
            {"problem_index": 2, "title": "Q2 (Medium)", "difficulty": "Medium", "max_score": 4},
            {"problem_index": 3, "title": "Q3 (Medium/Hard)", "difficulty": "Medium", "max_score": 5},
            {"problem_index": 4, "title": "Q4 (Hard)", "difficulty": "Hard", "max_score": 6}
        ]

    return {
        "session_code": session_code,
        "contest_id": contest_id,
        "contest_name": contest_name,
        "contest_number": contest_num,
        "session_date": formatted_date,
        "raw_date": date_str,
        "status": status,
        "discovery_source": discovery_source,
        "start_time_ist": "08:00 AM IST",
        "end_time_ist": "09:30 AM IST",
        "start_iso": start_dt.isoformat(),
        "end_iso": end_dt.isoformat(),
        "start_epoch_ms": int(start_dt.timestamp() * 1000),
        "end_epoch_ms": int(end_dt.timestamp() * 1000),
        "problems": problems
    }


