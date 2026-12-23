import re
import time
import json
import hashlib
import datetime
import asyncio
import httpx
from typing import Dict, Any, Tuple, Optional, List
from backend.config import settings
from backend.logger import logger

import threading
import random

# ============================================================================
# ARCHITECTURAL CLARITY: RANKING FIELDS DISTINCTION (§7)
# - public_profile_ranking / profile.ranking:
#     Represents the user's GLOBAL PROBLEM-SOLVING RANK on the LeetCode platform
#     (based on problem difficulty and count).
# - contest_global_ranking / userContestRanking.globalRanking:
#     Represents the user's CONTEST RATING RANK among all rated contest participants.
# No code path should assign or fall back between these two independent metrics!
# ============================================================================

_LEETCODE_MAX_CONCURRENCY = settings.LEETCODE_MAX_CONCURRENCY
_GQL_SEMAPHORES: Dict[int, asyncio.Semaphore] = {}

def _get_gql_semaphore() -> asyncio.Semaphore:
    try:
        loop = asyncio.get_running_loop()
        loop_id = id(loop)
        if loop_id not in _GQL_SEMAPHORES or getattr(_GQL_SEMAPHORES[loop_id], '_loop', None) != loop:
            _GQL_SEMAPHORES[loop_id] = asyncio.Semaphore(_LEETCODE_MAX_CONCURRENCY)
        return _GQL_SEMAPHORES[loop_id]
    except RuntimeError:
        return asyncio.Semaphore(_LEETCODE_MAX_CONCURRENCY)

class _LazyGQLSemaphore:
    """Proxy object for backward-compatibility with code referencing _GQL_SEMAPHORE."""
    async def __aenter__(self):
        sem = _get_gql_semaphore()
        return await sem.__aenter__()

    async def __aexit__(self, exc_type, exc_val, exc_tb):
        sem = _get_gql_semaphore()
        return await sem.__aexit__(exc_type, exc_val, exc_tb)

_GQL_SEMAPHORE = _LazyGQLSemaphore()

# In-memory cache: username -> { "timestamp": float, "data": dict }
_profile_cache: Dict[str, Dict[str, Any]] = {}

# Single-flight request deduplication
_in_flight_requests: Dict[str, asyncio.Future] = {}

# Thread-local HTTP connection storage to avoid cross-loop/cross-thread Event binding errors
_client_local = threading.local()

def get_httpx_client(req_timeout: float = 5.0) -> httpx.AsyncClient:
    try:
        current_loop = asyncio.get_running_loop()
    except RuntimeError:
        current_loop = None

    client = getattr(_client_local, "client", None)
    cached_loop = getattr(_client_local, "loop", None)

    if client is None or client.is_closed or cached_loop != current_loop:
        timeout_cfg = httpx.Timeout(
            connect=settings.LEETCODE_CONNECT_TIMEOUT, 
            read=req_timeout, 
            write=settings.LEETCODE_CONNECT_TIMEOUT, 
            pool=settings.LEETCODE_CONNECT_TIMEOUT
        )
        limits_cfg = httpx.Limits(max_keepalive_connections=settings.LEETCODE_MAX_CONCURRENCY, max_connections=settings.LEETCODE_MAX_CONCURRENCY * 2)
        client = httpx.AsyncClient(timeout=timeout_cfg, limits=limits_cfg, follow_redirects=True, http2=True)
        _client_local.client = client
        _client_local.loop = current_loop
    return client

class CircuitBreaker:
    def __init__(self, failure_threshold: int = 15, recovery_timeout: float = 60.0):
        self.state = "CLOSED"
        self.failure_count = 0
        self.last_failure_time = 0.0
        self.failure_threshold = failure_threshold
        self.recovery_timeout = recovery_timeout
        self._lock = threading.Lock()

    async def check(self) -> bool:
        with self._lock:
            if self.state == "OPEN":
                if time.time() - self.last_failure_time > self.recovery_timeout:
                    self.state = "HALF_OPEN"
                    return True
                return False
            return True

    async def record_success(self):
        with self._lock:
            if self.state != "CLOSED":
                logger.info(f"[CIRCUIT_BREAKER] State recovered to CLOSED.")
            self.state = "CLOSED"
            self.failure_count = 0

    async def record_failure(self):
        with self._lock:
            self.failure_count += 1
            self.last_failure_time = time.time()
            if self.state == "CLOSED" and self.failure_count >= self.failure_threshold:
                self.state = "OPEN"
                logger.error(f"[CIRCUIT_BREAKER] Threshold reached ({self.failure_count}). State set to OPEN.")
            elif self.state == "HALF_OPEN":
                self.state = "OPEN"
                logger.error("[CIRCUIT_BREAKER] Failure during HALF_OPEN. State returned to OPEN.")

circuit_breaker = CircuitBreaker(
    failure_threshold=settings.LEETCODE_CIRCUIT_FAILURE_THRESHOLD, 
    recovery_timeout=settings.LEETCODE_CIRCUIT_COOLDOWN
)

class AdaptiveBatchController:
    """
    Adaptive Batch Size & Rate Limiting Controller (Phase 8).
    Dynamically adjusts request batch size and delay window based on LeetCode API health.
    - Standard target: 15 students per batch.
    - On 429/503 or latency spikes: reduces batch size down to min_batch (e.g. 3) and increases backoff.
    - On consecutive successes: gradually restores normal batch size up to max_batch (15).
    """
    def __init__(self, initial_batch: int = 15, min_batch: int = 3, max_batch: int = 15):
        self.current_batch_size = initial_batch
        self.min_batch = min_batch
        self.max_batch = max_batch
        self.consecutive_successes = 0
        self.consecutive_failures = 0
        self._lock = threading.Lock()

    def report_success(self):
        with self._lock:
            self.consecutive_failures = 0
            self.consecutive_successes += 1
            if self.consecutive_successes >= 5 and self.current_batch_size < self.max_batch:
                self.current_batch_size = min(self.max_batch, self.current_batch_size + 2)
                self.consecutive_successes = 0
                logger.info(f"[ADAPTIVE_BATCH] API healthy. Scaled batch size up to {self.current_batch_size}")

    def report_failure(self, status_code: Optional[int] = None):
        with self._lock:
            self.consecutive_successes = 0
            self.consecutive_failures += 1
            if self.current_batch_size > self.min_batch:
                self.current_batch_size = max(self.min_batch, self.current_batch_size // 2)
                logger.warning(f"[ADAPTIVE_BATCH] API pressure/error (status={status_code}). Scaled batch size down to {self.current_batch_size}")

    def get_batch_size(self) -> int:
        with self._lock:
            return self.current_batch_size

adaptive_batch_controller = AdaptiveBatchController()


LEETCODE_GRAPHQL_URL = "https://leetcode.com/graphql"
USER_CONTEST_QUERY = """
query userContestRankingInfo($username: String!) {
  userContestRanking(username: $username) {
    attendedContestsCount
    rating
    globalRanking
    totalParticipants
    topPercentage
    badge {
      name
    }
  }
  userContestRankingHistory(username: $username) {
    attended
    trendDirection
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
}
"""

RESERVED_USERNAMES = {
    'contest', 'problems', 'explore', 'discuss', 'interview',
    'store', 'signup', 'login', 'profile', 'account', 'problemset'
}

def clear_leetcode_cache(username: Optional[str] = None):
    """Clears in-memory profile cache for a specific username or entire cache if None."""
    global _profile_cache
    if username:
        u_norm = username.strip().lower()
        _profile_cache.pop(u_norm, None)
    else:
        _profile_cache.clear()

def extract_leetcode_username(url_or_username: Optional[str]) -> Tuple[Optional[str], Optional[str], str]:
    """
    Extract username and generate standardized profile URL from LeetCode URL or username string.
    Normalizes URLs with trailing slashes, query parameters, or domain paths.
    Examples:
      - https://leetcode.com/u/john_doe/ -> ("john_doe", "https://leetcode.com/u/john_doe/", "OK")
      - https://leetcode.com/u/john_doe/?ref=123 -> ("john_doe", "https://leetcode.com/u/john_doe/", "OK")
      - https://leetcode.com/john_doe -> ("john_doe", "https://leetcode.com/u/john_doe/", "OK")
      - john_doe -> ("john_doe", "https://leetcode.com/u/john_doe/", "OK")
    Returns (username, profile_url, status)
    """
    if not url_or_username or not url_or_username.strip():
        return None, None, "MISSING LINK"
    
    cleaned = url_or_username.strip()

    # Strip query strings and URL fragments
    cleaned = cleaned.split('?')[0].split('#')[0].strip()

    # If full URL is provided, ensure domain is strictly leetcode.com
    if re.match(r'^https?:\/\/', cleaned, flags=re.IGNORECASE):
        if not re.match(r'^https?:\/\/(?:www\.)?leetcode\.com\/', cleaned, flags=re.IGNORECASE):
            return None, None, "INVALID LINK"
    
    # Handle pure username string if given (no protocol)
    if re.match(r'^[a-zA-Z0-9_-]{3,35}$', cleaned):
        if cleaned.lower() not in RESERVED_USERNAMES:
            std_url = f"https://leetcode.com/u/{cleaned}/"
            return cleaned, std_url, "OK"
        return None, None, "INVALID LINK"

    # Strip domain and prefixes like /u/, /login/, /profile/
    cleaned_path = re.sub(
        r'^https?:\/\/(?:www\.)?leetcode\.com\/(?:u\/)?(?:login\/)?(?:profile\/)?',
        '',
        cleaned,
        flags=re.IGNORECASE
    )
    cleaned_path = cleaned_path.strip('/')
    
    match = re.match(r'^([a-zA-Z0-9_-]{3,35})', cleaned_path)
    if match:
        username = match.group(1)
        if username.lower() in RESERVED_USERNAMES:
            return None, None, "INVALID LINK"
        std_url = f"https://leetcode.com/u/{username}/"
        return username, std_url, "OK"
    
    return None, None, "INVALID LINK"

GRAPHQL_URL = "https://leetcode.com/graphql"

# PROFILE + STATS + CONTEST + BADGES + LANGUAGES (Combined, sans calendar for safety)
USER_PROFILE_QUERY = """
query userPublicProfile($username: String!) {
  matchedUser(username: $username) {
    username
    profile {
      ranking
      userAvatar
      realName
      aboutMe
      school
      company
      countryName
      reputation
    }
    submitStats: submitStatsGlobal {
      acSubmissionNum {
        difficulty
        count
      }
    }
    badges {
      id
      displayName
      icon
      creationDate
    }
    languageProblemCount {
      languageName
      problemsSolved
    }
    tagProblemCounts {
      advanced {
        tagName
        tagSlug
        problemsSolved
      }
      intermediate {
        tagName
        tagSlug
        problemsSolved
      }
      fundamental {
        tagName
        tagSlug
        problemsSolved
      }
    }
  }
  userContestRanking(username: $username) {
    attendedContestsCount
    rating
    globalRanking
    totalParticipants
    topPercentage
  }
  userContestRankingHistory(username: $username) {
    attended
    trendDirection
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
}
"""

USER_CALENDAR_QUERY = """
query userCalendar($username: String!) {
  matchedUser(username: $username) {
    userCalendar {
      streak
      totalActiveDays
      submissionCalendar
    }
  }
}
"""

# Note: USER_CONTEST_QUERY is defined above with userContestRanking + userContestRankingHistory


def fetch_leetcode_profile_sync(
    url_or_username: Optional[str],
    force_refresh: bool = False,
    timeout: Optional[float] = None,
    max_retries: Optional[int] = None
) -> Dict[str, Any]:
    """Synchronous wrapper for fetch_leetcode_profile."""
    try:
        loop = asyncio.get_event_loop()
    except RuntimeError:
        loop = asyncio.new_event_loop()
        asyncio.set_event_loop(loop)
    
    return loop.run_until_complete(
        fetch_leetcode_profile(
            url_or_username=url_or_username,
            force_refresh=force_refresh,
            timeout=timeout,
            max_retries=max_retries
        )
    )

_in_flight_requests = {}

async def fetch_leetcode_profile(
    url_or_username: Optional[str],
    force_refresh: bool = False,
    timeout: Optional[float] = None,
    max_retries: Optional[int] = None
) -> Dict[str, Any]:
    """
    Core function to fetch and parse LeetCode profile, stats, and contest data.
    Uses robust identity matching (Rule 4).
    Implements single-flight request deduplication.
    """
    username, std_url, status = extract_leetcode_username(url_or_username)
    if not username:
        return {
            "username": url_or_username,
            "profile_url": None,
            "total_solved": None,
            "status": status,
            "sync_status": "failed",
            "validation_status": "failed",
            "error": f"Invalid format ({status})",
            "error_message": f"Invalid format ({status})",
            "fetch_duration": 0
        }

    # Single-flight deduplication
    global _in_flight_requests
    if username in _in_flight_requests:
        logger.info(f"[SINGLE-FLIGHT] Coalescing request for '{username}'")
        return await _in_flight_requests[username]

    fut = asyncio.Future()
    _in_flight_requests[username] = fut
    try:
        res = await _fetch_leetcode_profile_impl(username, std_url, force_refresh, max_retries or 2, timeout or 5.0)
        fut.set_result(res)
        return res
    except Exception as e:
        fut.set_exception(e)
        raise
    finally:
        _in_flight_requests.pop(username, None)

async def _fetch_leetcode_profile_impl(username: str, std_url: Optional[str] = None, force_refresh: bool = False, retries: int = 2, req_timeout: float = 5.0) -> Dict[str, Any]:
    """
    Fetches publicly available LeetCode profile statistics cleanly and safely.
    Strictly distinguishes Public Profile stats, Official Contest participation, and Virtual Contest participation.
    """
    start_time = time.time()
    username = username.lower()

    # Check in-memory cache
    now = time.time()
    cache_ttl = settings.CACHE_DURATION * 60
    if not force_refresh and username in _profile_cache:
        cached_item = _profile_cache[username]
        if now - cached_item["timestamp"] < cache_ttl:
            return cached_item["data"]

    if not await circuit_breaker.check():
        duration = round(time.time() - start_time, 3)
        return {
            "username": username,
            "profile_url": None,
            "total_solved": None,
            "status": "CIRCUIT_OPEN",
            "sync_status": "failed",
            "validation_status": "failed",
            "error": "Circuit breaker OPEN",
            "error_message": "Circuit breaker OPEN",
            "fetch_duration": duration
        }

    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        "Content-Type": "application/json",
        "Accept": "*/*",
        "Accept-Language": "en-US,en;q=0.9,en;q=0.8",
        "Accept-Encoding": "gzip, deflate, br",
        "Sec-Fetch-Dest": "empty",
        "Sec-Fetch-Mode": "cors",
        "Sec-Fetch-Site": "same-origin",
        "Origin": "https://leetcode.com",
        "Referer": f"https://leetcode.com/u/{username}/"
    }

    matched_user = None
    gql_data = None
    has_contest_gql_error = False
    last_error_detail = ""

    # Fine-grained timeouts handled by global client
    client = get_httpx_client(req_timeout)

    try:
        # 1. Fetch Profile & Submission Stats
        payload_profile = {
            "query": USER_PROFILE_QUERY,
            "variables": {"username": username},
            "operationName": "userPublicProfile"
        }

        for attempt in range(1, retries + 1):
            try:
                async with _GQL_SEMAPHORE:
                    res = await client.post(GRAPHQL_URL, json=payload_profile, headers=headers)
                if res.status_code == 200:
                    data = res.json()
                    gql_errors = data.get("errors")
                    if gql_errors and not data.get("data"):
                        last_error_detail = f"GraphQL Error: {gql_errors[0].get('message', 'Unknown GraphQL error')}"
                        logger.warning(f"GraphQL error for '{username}' (Attempt {attempt}/{retries}): {last_error_detail}")
                    else:
                        gql_data = data.get("data", {})
                        if gql_errors:
                            has_contest_gql_error = any(
                                "contest" in str(err.get("path", "")).lower() or "contest" in str(err.get("message", "")).lower()
                                for err in gql_errors if isinstance(err, dict)
                            )
                        matched_user = gql_data.get("matchedUser")
                        if matched_user is not None:
                            await circuit_breaker.record_success()
                            adaptive_batch_controller.report_success()
                            break
                        else:
                            last_error_detail = f"User '{username}' does not exist on LeetCode (matchedUser is null)"
                            break
                elif res.status_code in [429, 403]:
                    if res.status_code != 403:
                        await circuit_breaker.record_failure()
                    adaptive_batch_controller.report_failure(res.status_code)
                    retry_after = res.headers.get("Retry-After")
                    if retry_after and retry_after.isdigit():
                        backoff_sec = min(30.0, float(retry_after) + random.uniform(0.1, 0.5))
                    else:
                        backoff_sec = min(30.0, (2.0 ** attempt) + random.uniform(1.0, 3.0))
                    last_error_detail = f"HTTP {res.status_code} Blocked (Backoff {round(backoff_sec, 2)}s)"
                    logger.warning(f"LeetCode {res.status_code} Block for '{username}' (Attempt {attempt}/{retries}). Backoff {round(backoff_sec, 2)}s")
                    if attempt < retries:
                        await asyncio.sleep(backoff_sec)
                        continue
                else:
                    await circuit_breaker.record_failure()
                    adaptive_batch_controller.report_failure(res.status_code)
                    last_error_detail = f"HTTP {res.status_code} response from LeetCode"
                    logger.warning(f"LeetCode returned HTTP {res.status_code} for user '{username}' (Attempt {attempt}/{retries})")
            
            except httpx.TimeoutException:
                await circuit_breaker.record_failure()
                adaptive_batch_controller.report_failure(504)
                last_error_detail = "Network timeout"
                logger.warning(f"Timeout fetching profile for '{username}' (Attempt {attempt}/{retries})")
            except (httpx.RemoteProtocolError, httpx.ConnectError, httpx.NetworkError) as net_err:
                await circuit_breaker.record_failure()
                adaptive_batch_controller.report_failure(503)
                last_error_detail = f"Network connection drop ({type(net_err).__name__})"
                logger.warning(f"Connection issue for '{username}' (Attempt {attempt}/{retries}): {last_error_detail}")
            except Exception as e:
                last_error_detail = f"{type(e).__name__}: {str(e) or 'Request failed'}"
                logger.warning(f"Error fetching profile for '{username}' (Attempt {attempt}/{retries}): {last_error_detail}")

            if attempt < retries and matched_user is None and "matchedUser is null" not in last_error_detail:
                jitter = random.uniform(0.1, 0.5)
                await asyncio.sleep((1.5 ** attempt) + jitter)

        # Handle profile not found (404 / matchedUser is null) or network failures
        if not matched_user:
            duration = round(time.time() - start_time, 3)
            is_404 = "matchedUser is null" in last_error_detail
            status_code = "INVALID_USERNAME" if is_404 else "FETCH_FAILED"
            sync_code = "invalid_username" if is_404 else "fetch_failed"
            val_code = "invalid_username" if is_404 else "fetch_failed"
            err_msg = f"LeetCode profile not found (404)" if is_404 else f"Profile fetch failed: {last_error_detail}"

            result = {
                "username": username,
                "profile_url": None,
                "total_solved": None,
                "easy_solved": None,
                "medium_solved": None,
                "hard_solved": None,
                "contest_rating": None,
                "contest_global_rank": None,
                "contest_global_ranking": None,
                "contest_status": "failed",
                "leetcode_global_rank": None,
                "public_profile_ranking": None,
                "active_days": None,
                "max_streak": None,
                "recent_accepted": None,
                "recent_contest_name": None,
                "recent_contest_score": None,
                "recent_contest_type": "UNKNOWN",
                "contest_participations": [],
                "status": status_code,
                "sync_status": sync_code,
                "validation_status": val_code,
                "error": err_msg,
                "error_message": err_msg,
                "fetch_duration": duration
            }
            if is_404:
                _profile_cache[username] = {"timestamp": now, "data": result}
            return result

        # Rule 4: IDENTITY MATCHING — CRITICAL
        canonical_username = matched_user.get("username")
        if not canonical_username or canonical_username.lower() != username.lower():
            duration = round(time.time() - start_time, 3)
            err_msg = f"Identity mismatch: returned '{canonical_username}' != candidate '{username}'"
            logger.warning(f"[IDENTITY_MISMATCH] {err_msg}")
            result = {
                "username": username,
                "profile_url": None,
                "total_solved": None,
                "easy_solved": None,
                "medium_solved": None,
                "hard_solved": None,
                "contest_rating": None,
                "contest_global_rank": None,
                "contest_global_ranking": None,
                "contest_status": "failed",
                "leetcode_global_rank": None,
                "public_profile_ranking": None,
                "active_days": None,
                "max_streak": None,
                "recent_accepted": None,
                "recent_contest_name": None,
                "recent_contest_score": None,
                "recent_contest_type": "UNKNOWN",
                "contest_participations": [],
                "status": "IDENTITY_MISMATCH",
                "sync_status": "identity_mismatch",
                "validation_status": "identity_mismatch",
                "error": err_msg,
                "error_message": err_msg,
                "fetch_duration": duration
            }
            _profile_cache[username] = {"timestamp": now, "data": result}
            return result

        # Rule 2: Canonical profile URL generated ONLY after successful verification
        canonical_profile_url = f"https://leetcode.com/u/{canonical_username}/"

        # Parse submission stats
        submit_stats = (
            matched_user.get("submitStatsGlobal", {}).get("acSubmissionNum") or 
            matched_user.get("submitStats", {}).get("acSubmissionNum") or []
        )
        solved_map = {item.get("difficulty"): item.get("count", 0) for item in submit_stats if isinstance(item, dict)}

        total_solved = solved_map.get("All", 0)
        easy_solved = solved_map.get("Easy", 0)
        medium_solved = solved_map.get("Medium", 0)
        hard_solved = solved_map.get("Hard", 0)
        profile_ranking = matched_user.get("profile", {}).get("ranking")

        # Parse calendar info safely (in a secondary query so private calendar permissions never invalidate matchedUser)
        user_calendar = matched_user.get("userCalendar") or {}
        if not user_calendar:
            try:
                payload_cal = {
                    "query": USER_CALENDAR_QUERY,
                    "variables": {"username": canonical_username},
                    "operationName": "userCalendar"
                }
                async with _GQL_SEMAPHORE:
                    res_cal = await client.post(GRAPHQL_URL, json=payload_cal, headers=headers)
                if res_cal.status_code == 200:
                    cal_data = res_cal.json().get("data", {})
                    if cal_data and cal_data.get("matchedUser"):
                        user_calendar = cal_data["matchedUser"].get("userCalendar") or {}
            except Exception as cal_err:
                logger.debug(f"Optional userCalendar fetch failed for '{canonical_username}': {cal_err}")

        active_days = user_calendar.get("totalActiveDays")
        max_streak = user_calendar.get("streak")
        raw_calendar = user_calendar.get("submissionCalendar")
        if isinstance(raw_calendar, dict):
            submission_calendar_json = json.dumps(raw_calendar)
        elif isinstance(raw_calendar, str):
            submission_calendar_json = raw_calendar
        else:
            submission_calendar_json = None

        # 2. Fetch Contest Ranking & History (Phase B)
        contest_rating = None
        contest_global_ranking = None
        attended_count = None
        recent_contest_name = None
        recent_contest_score = None
        recent_contest_type = "UNKNOWN"
        contest_status = "failed"
        contest_participations = []

        # 2. Parse Contest Ranking & History (Phase B - Combined Query with safe fallback on partial failure)
        contest_key_present = isinstance(gql_data, dict) and ("userContestRanking" in gql_data)
        contest_info = (gql_data or {}).get("userContestRanking") if (contest_key_present and not has_contest_gql_error) else None
        contest_history = ((gql_data or {}).get("userContestRankingHistory") or []) if (contest_key_present and not has_contest_gql_error) else []

        contest_fetch_ok = contest_key_present and not has_contest_gql_error
        if not contest_fetch_ok:
            payload_contest = {
                "query": USER_CONTEST_QUERY,
                "variables": {"username": canonical_username},
                "operationName": "userContestRankingInfo",
            }
            for c_attempt in range(1, 3):
                try:
                    async with _GQL_SEMAPHORE:
                        res_c = await client.post(GRAPHQL_URL, json=payload_contest, headers=headers)
                    if res_c.status_code == 200:
                        c_payload = res_c.json() or {}
                        c_errs = c_payload.get("errors") or []
                        c_data = c_payload.get("data")
                        if c_data is not None and not any(
                            "contest" in str(e.get("path", "")).lower() or "contest" in str(e.get("message", "")).lower()
                            for e in c_errs if isinstance(e, dict)
                        ):
                            contest_info = c_data.get("userContestRanking")
                            contest_history = c_data.get("userContestRankingHistory") or []
                            contest_fetch_ok = True
                            break
                    if c_attempt < 2:
                        await asyncio.sleep(1.0 * c_attempt)
                except Exception as c_err:
                    logger.debug(f"Contest fallback fetch error for '{canonical_username}' (Attempt {c_attempt}/2): {c_err}")
                    if c_attempt < 2:
                        await asyncio.sleep(1.0 * c_attempt)

        if not contest_fetch_ok:
            contest_status = "failed"
        elif contest_info is not None and isinstance(contest_info, dict):
            contest_status = "ok"
            c_rating = contest_info.get("rating")
            if c_rating is not None:
                contest_rating = round(float(c_rating), 1)
            c_grank = contest_info.get("globalRanking")
            if c_grank is not None:
                contest_global_ranking = c_grank
            c_att = contest_info.get("attendedContestsCount")
            if c_att is not None:
                attended_count = int(c_att)
        elif contest_history:
            contest_status = "unrated"
        else:
            contest_status = "unrated"

        if contest_status != "failed" and isinstance(contest_history, list):
            try:
                attended_contests = [c for c in contest_history if isinstance(c, dict) and (c.get("attended") or ((c.get("problemsSolved") or 0) > 0))]
                if attended_contests:
                    latest = attended_contests[-1]
                    recent_contest_name = latest.get("contest", {}).get("title")
                    solved = latest.get("problemsSolved") or 0
                    total = latest.get("totalProblems", 4)
                    recent_contest_score = f"{solved} / {total}"
                    recent_contest_type = "OFFICIAL" if latest.get("attended") else "VIRTUAL"

                for item in contest_history:
                    if not isinstance(item, dict):
                        continue
                    try:
                        c_title = item.get("contest", {}).get("title") or "Weekly Contest"
                        c_start = item.get("contest", {}).get("startTime")
                        c_solved = item.get("problemsSolved") or 0
                        c_total = item.get("totalProblems", 4)
                        c_rank = item.get("ranking")
                        c_entry_rating = item.get("rating")
                        is_attended = bool(item.get("attended", False))

                        if is_attended:
                            part_type = "OFFICIAL"
                        elif c_solved > 0:
                            part_type = "VIRTUAL"
                        else:
                            part_type = "UNKNOWN"

                        if part_type != "UNKNOWN":
                            contest_participations.append({
                                "contest_name": c_title,
                                "contest_date": datetime.datetime.fromtimestamp(c_start, datetime.timezone.utc).strftime("%Y-%m-%d") if c_start else None,
                                "participation_type": part_type,
                                "registered": True,
                                "started": True,
                                "submitted": True if c_solved > 0 else False,
                                "problems_solved": c_solved,
                                "total_problems": c_total,
                                "contest_rank": c_rank if (part_type == "OFFICIAL" and c_rank is not None) else None,
                                "contest_rating_after": round(float(c_entry_rating), 1) if (part_type == "OFFICIAL" and c_entry_rating is not None) else None,
                                "source": "leetcode_graphql"
                            })
                    except Exception as item_err:
                        logger.warning(f"Skipping malformed contest history item: {item_err}")
            except Exception as e:
                logger.info(f"Contest participations skipped for '{canonical_username}': {e}")

        # Statistics Validation: easy + medium + hard == total_solved
        calculated_total = easy_solved + medium_solved + hard_solved
        if total_solved == 0 and calculated_total > 0:
            total_solved = calculated_total

        is_valid_sum = (easy_solved + medium_solved + hard_solved == total_solved)
        sync_status = "success" if is_valid_sum else "mismatch"
        error_detail = None if is_valid_sum else f"Difficulty sum mismatch: {easy_solved} + {medium_solved} + {hard_solved} != {total_solved}"
        if not is_valid_sum:
            logger.warning(f"CRITICAL STATS MISMATCH for user '{username}': {error_detail}")

        # Parse Language Stats
        raw_lang_data = matched_user.get("languageProblemCount") or []
        languages_list = []
        for l_item in raw_lang_data:
            if isinstance(l_item, dict) and l_item.get("languageName"):
                languages_list.append({
                    "language_name": l_item["languageName"],
                    "problems_solved": l_item.get("problemsSolved", 0)
                })

        # Parse DSA Topic/Skills Stats (tagProblemCounts)
        tag_data = matched_user.get("tagProblemCounts") or {}
        skills_list = []
        tier_map = {"advanced": "advanced", "intermediate": "intermediate", "fundamental": "fundamental"}
        for tier_key, tier_label in tier_map.items():
            tier_items = tag_data.get(tier_key) or []
            for t_item in tier_items:
                if isinstance(t_item, dict) and t_item.get("tagName") and (t_item.get("problemsSolved") or 0) > 0:
                    skills_list.append({
                        "topic_name": t_item["tagName"],
                        "topic_slug": t_item.get("tagSlug", ""),
                        "problems_solved": t_item.get("problemsSolved", 0),
                        "topic_tier": tier_label
                    })

        # Parse Live Badges strictly when present on matchedUser GraphQL payload
        raw_badges = matched_user.get("badges")
        badges_list: Optional[List[Dict[str, Any]]] = None
        if isinstance(raw_badges, list):
            badges_list = [
                {
                    "badge_id": str(b.get("id", "")),
                    "display_name": b.get("displayName"),
                    "icon_url": b.get("icon"),
                    "awarded_at": b.get("creationDate"),
                }
                for b in raw_badges
                if isinstance(b, dict) and b.get("id")
            ]

        logger.info(f"[FETCHER] '{canonical_username}': {len(languages_list)} languages, {len(skills_list)} DSA topics fetched")

        # Best-effort Phase E recent accepted submissions (up to 20 — never fails profile sync)
        recent_submissions_list = []
        try:
            recent_subs_res = await fetch_recent_submissions(canonical_username, client=client, limit=20, retries=1)
            if isinstance(recent_subs_res, dict) and recent_subs_res.get("status") == "ok":
                recent_submissions_list = (recent_subs_res.get("data") or {}).get("submissions") or []
        except Exception as sub_err:
            logger.debug(f"[FETCHER] Optional recent submissions skipped for '{canonical_username}': {sub_err}")

        duration = round(time.time() - start_time, 3)
        verified_at = datetime.datetime.now(datetime.timezone.utc).isoformat()

        result = {
            "username": canonical_username,
            "profile_url": canonical_profile_url,
            "total_solved": total_solved,
            "easy_solved": easy_solved,
            "medium_solved": medium_solved,
            "hard_solved": hard_solved,
            "contest_rating": contest_rating,
            "contest_global_rank": contest_global_ranking,
            "contest_global_ranking": contest_global_ranking,
            "attended_count": attended_count,
            "contest_status": contest_status,
            "leetcode_global_rank": profile_ranking,
            "public_profile_ranking": profile_ranking,
            "active_days": active_days,
            "max_streak": max_streak,
            "submission_calendar_json": submission_calendar_json,
            "recent_accepted": total_solved,
            "recent_contest_name": recent_contest_name,
            "recent_contest_score": recent_contest_score,
            "recent_contest_type": recent_contest_type,
            "contest_participations": contest_participations,
            "status": "success" if is_valid_sum else "MISMATCH",
            "sync_status": sync_status,
            "validation_status": "verified" if is_valid_sum else "mismatch",
            "source": "leetcode_public_profile",
            "last_verified_at": verified_at,
            "error": error_detail,
            "error_message": error_detail,
            "fetch_duration": duration,
            "badges": badges_list,
            "languages": languages_list,
            "skills": skills_list,
            "recent_submissions": recent_submissions_list,
        }

        # Do not cache failed contest results so subsequent calls can retry (§6)
        if contest_status != "failed":
            _profile_cache[username] = {"timestamp": now, "data": result}
        return result

    except Exception as exc:
        logger.error(f"Unexpected error in fetch_public_profile for {username}: {exc}")
        return {
            "username": username,
            "status": "FETCH_FAILED",
            "sync_status": "fetch_failed",
            "error_message": str(exc),
            "fetch_duration": 0.0
        }

# 
# NEW GRAPHQL QUERIES (Phase C, D, E)
# 

# Phase C — Topic stats
USER_TOPIC_QUERY = """
query userTagProblemCounts($username: String!) {
  matchedUser(username: $username) {
    tagProblemCounts {
      advanced     { tagName tagSlug problemsSolved }
      intermediate { tagName tagSlug problemsSolved }
      fundamental  { tagName tagSlug problemsSolved }
    }
  }
}
"""

# Phase D — Submission calendar
USER_CALENDAR_QUERY = """
query userCalendar($username: String!, $year: Int) {
  matchedUser(username: $username) {
    userCalendar(year: $year) {
      submissionCalendar
      totalActiveDays
      streak
    }
  }
}
"""

# Phase E — Recent accepted submissions (capped at 20 — NOT exhaustive history)
USER_RECENT_SUBMISSIONS_QUERY = """
query recentAcSubmissions($username: String!, $limit: Int!) {
  recentAcSubmissionList(username: $username, limit: $limit) {
    id
    title
    titleSlug
    timestamp
    statusDisplay
    lang
    runtime
    memory
  }
}
"""


# 
# TYPED ASYNC FETCH FUNCTIONS WITH EXPLICIT BACKOFF
# Return shape: {"status": "ok"|"rate_limited"|"timeout"|"not_found"|"identity_mismatch"|"error", "data": ...}
# 

def _make_headers(username: str) -> dict:
    safe_username = re.sub(r'[^a-zA-Z0-9_-]', '', username or '') or 'leetcode'
    return {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        "Content-Type": "application/json",
        "Accept": "*/*",
        "Accept-Language": "en-US,en;q=0.9",
        "Origin": "https://leetcode.com",
        "Referer": f"https://leetcode.com/u/{safe_username}/",
    }


import random

_GQL_CACHE: Dict[str, Any] = {}
_GQL_CACHE_TTL = 5.0

async def _gql_post(
    client: Any,
    query: str,
    variables: dict,
    operation: str,
    username: str,
    retries: int = 2,
    backoff_base: float = 1.5,
) -> Dict[str, Any]:
    """
    Single GraphQL POST with exponential backoff and randomized jitter.
    Strictly bounded by a global semaphore to prevent HTTP connection starvation.
    Handles 429 (rate limit), 5xx (server error), timeouts.
    Returns canonical result dict — never raises.
    """
    var_hash = hashlib.md5((query + json.dumps(variables or {}, sort_keys=True)).encode()).hexdigest()
    cache_key = f"{username}:{operation}:{var_hash}"
    now = time.monotonic()
    if cache_key in _GQL_CACHE:
        cached_time, cached_result = _GQL_CACHE[cache_key]
        if now - cached_time < _GQL_CACHE_TTL:
            return cached_result

    if not await circuit_breaker.check():
        return {"status": "error", "data": None, "detail": "Circuit breaker OPEN"}

    headers = _make_headers(username)
    payload = {"query": query, "variables": variables, "operationName": operation}

    for attempt in range(1, retries + 1):
        try:
            async with _GQL_SEMAPHORE:
                res = await client.post(GRAPHQL_URL, json=payload, headers=headers)

            if res.status_code == 429:
                await circuit_breaker.record_failure()
                wait = min(backoff_base ** attempt, 60.0) + random.uniform(0.0, 1.0)
                logger.warning(f"[RATE_LIMIT] {username}/{operation} attempt {attempt} — waiting {wait:.1f}s")
                if attempt < retries:
                    await asyncio.sleep(wait)
                    continue
                return {"status": "rate_limited", "data": None}

            if res.status_code >= 500:
                await circuit_breaker.record_failure()
                wait = min(backoff_base ** attempt, 30.0) + random.uniform(0.0, 1.0)
                logger.warning(f"[SERVER_ERROR] {username}/{operation} HTTP {res.status_code} attempt {attempt}")
                if attempt < retries:
                    await asyncio.sleep(wait)
                    continue
                return {"status": "error", "data": None, "detail": f"HTTP {res.status_code}"}

            if res.status_code != 200:
                return {"status": "error", "data": None, "detail": f"HTTP {res.status_code}"}

            body = res.json()
            gql_errors = body.get("errors")
            gql_data   = body.get("data", {})

            if gql_errors and not gql_data:
                msg = gql_errors[0].get("message", "") if gql_errors else ""
                return {"status": "error", "data": None, "detail": msg}

            await circuit_breaker.record_success()
            res_dict = {"status": "ok", "data": gql_data}
            _GQL_CACHE[cache_key] = (time.monotonic(), res_dict)
            return res_dict

        except httpx.TimeoutException:
            await circuit_breaker.record_failure()
            logger.warning(f"[TIMEOUT] {username}/{operation} attempt {attempt}")
            if attempt < retries:
                await asyncio.sleep((backoff_base ** attempt) + random.uniform(0.0, 1.0))
                continue
            return {"status": "timeout", "data": None}

        except (httpx.RemoteProtocolError, httpx.ConnectError, httpx.NetworkError) as net_err:
            await circuit_breaker.record_failure()
            logger.warning(f"[NETWORK] {username}/{operation} {type(net_err).__name__} attempt {attempt}")
            if attempt < retries:
                await asyncio.sleep((backoff_base ** attempt) + random.uniform(0.0, 1.0))
                continue
            return {"status": "error", "data": None, "detail": str(net_err)}

        except Exception as exc:
            logger.error(f"[UNEXPECTED] {username}/{operation}: {exc}")
            return {"status": "error", "data": None, "detail": str(exc)}

    return {"status": "error", "data": None, "detail": "Max retries exceeded"}


async def fetch_profile_and_stats(
    username: str,
    client: Any,
    retries: int = 3,
    backoff_base: float = 1.5,
) -> Dict[str, Any]:
    """
    Phase A fetch: profile identity + problem stats + badges + languages.
    Returns parsed dict or error status.
    """
    result = await _gql_post(
        client, USER_PROFILE_QUERY, {"username": username},
        "userPublicProfile", username, retries, backoff_base
    )
    if result["status"] != "ok":
        return result

    matched = result["data"].get("matchedUser")
    if matched is None:
        return {"status": "not_found", "data": None}

    # Identity check — required before storing anything
    canonical = matched.get("username", "")
    if canonical.lower() != username.lower():
        return {"status": "identity_mismatch", "data": None,
                "detail": f"returned '{canonical}' != requested '{username}'"}

    profile = matched.get("profile") or {}
    submit_stats = (
        matched.get("submitStatsGlobal", {}).get("acSubmissionNum") or
        matched.get("submitStats", {}).get("acSubmissionNum") or []
    )
    solved_map = {item["difficulty"]: item["count"] for item in submit_stats if isinstance(item, dict)}

    badges_raw = matched.get("badges") or []
    badges = []
    for b in badges_raw:
        if isinstance(b, dict):
            badges.append({
                "badge_id":     str(b.get("id", "")),
                "display_name": b.get("displayName"),
                "icon_url":     b.get("icon"),
                "awarded_at":   b.get("creationDate"),
            })

    languages_raw = matched.get("languageProblemCount") or []
    languages = [
        {"language_name": lp["languageName"], "problems_solved": lp["problemsSolved"]}
        for lp in languages_raw if isinstance(lp, dict)
    ]

    skills_raw = matched.get("tagProblemCounts") or {}
    skills = []
    if isinstance(skills_raw, dict):
        for tier_name in ["advanced", "intermediate", "fundamental"]:
            for item in skills_raw.get(tier_name, []):
                if isinstance(item, dict) and item.get("problemsSolved", 0) > 0:
                    skills.append({
                        "topic_name": item.get("tagName"),
                        "topic_slug": item.get("tagSlug"),
                        "problems_solved": item.get("problemsSolved"),
                        "topic_tier": tier_name
                    })

    # Calendar & streak
    user_cal = matched.get("userCalendar") or {}
    cal_streak = user_cal.get("streak")
    cal_active_days = user_cal.get("totalActiveDays")
    cal_sub_raw = user_cal.get("submissionCalendar")
    cal_json_str = cal_sub_raw if isinstance(cal_sub_raw, str) else (json.dumps(cal_sub_raw) if cal_sub_raw else "{}")

    return {
        "status": "ok",
        "data": {
            "canonical_username":      canonical,
            "profile_url":            f"https://leetcode.com/u/{canonical}/",
            "real_name":              profile.get("realName"),
            "avatar_url":             profile.get("userAvatar"),
            "about_me":               profile.get("aboutMe"),
            "school":                 profile.get("school"),
            "company":                profile.get("company"),
            "country":                profile.get("countryName"),
            "reputation":             profile.get("reputation"),
            "profile_global_ranking": profile.get("ranking"),
            "total_solved":           solved_map.get("All"),
            "easy_solved":            solved_map.get("Easy"),
            "medium_solved":          solved_map.get("Medium"),
            "hard_solved":            solved_map.get("Hard"),
            "badges":                 badges,
            "languages":              languages,
            "skills":                 skills,
            "streak":                 cal_streak,
            "max_streak":             cal_streak,
            "total_active_days":      cal_active_days,
            "submission_calendar_json": cal_json_str,
        }
    }


async def fetch_contest_data(
    username: str,
    client: Any,
    retries: int = 3,
    backoff_base: float = 1.5,
) -> Dict[str, Any]:
    """
    Phase B fetch: contest standing + full history.
    Weekly and Biweekly come from the SAME history array — filtered by title prefix.
    """
    result = await _gql_post(
        client, USER_CONTEST_QUERY, {"username": username},
        "userContestRankingInfo", username, retries, backoff_base
    )
    if result["status"] != "ok":
        return result

    data         = result["data"]
    ranking_info = data.get("userContestRanking") or {}
    history_raw  = data.get("userContestRankingHistory") or []

    history = []
    most_recent_name = None
    most_recent_type = None

    for item in reversed(history_raw):  # reversed = newest first
        if not isinstance(item, dict):
            continue
        c_info   = item.get("contest") or {}
        c_title  = c_info.get("title") or ""
        c_start  = c_info.get("startTime")
        attended = bool(item.get("attended", False))

        c_type = (
            "weekly"   if c_title.startswith("Weekly Contest") else
            "biweekly" if c_title.startswith("Biweekly Contest") else "other"
        )

        entry = {
            "contest_name":        c_title,
            "contest_type":        c_type,
            "contest_start_time":  datetime.datetime.fromtimestamp(c_start, datetime.timezone.utc) if c_start else None,
            "attended":            attended,
            "problems_solved":     item.get("problemsSolved") or 0,
            "total_problems":      item.get("totalProblems", 4),
            "finish_time_seconds": item.get("finishTimeInSeconds"),
            "contest_rank":        item.get("ranking") if attended else None,
            "rating_after":        item.get("rating"),
        }
        history.append(entry)

        if most_recent_name is None and attended:
            most_recent_name = c_title
            most_recent_type = c_type

    c_rating = ranking_info.get("rating")
    c_global_rank = ranking_info.get("globalRanking")
    raw_attended = ranking_info.get("attendedContestsCount")
    rated_attended = sum(
        1 for item in history
        if item.get("attended") and ((item.get("problems_solved") or 0) > 0 or (item.get("contest_rank") or 0) > 0)
    )
    final_attended = int(raw_attended) if raw_attended is not None else (rated_attended if rated_attended > 0 else None)

    raw_top_pct = ranking_info.get("topPercentage")
    total_participants = ranking_info.get("totalParticipants")
    if raw_top_pct is None and c_global_rank is not None and isinstance(c_global_rank, int) and c_global_rank > 0 and total_participants is not None and total_participants > 0:
        raw_top_pct = round((c_global_rank / float(total_participants)) * 100, 1)

    return {
        "status": "ok",
        "data": {
            "contest_rating":           round(float(c_rating), 1) if c_rating is not None else None,
            "contest_global_ranking":   c_global_rank,
            "attended_count":           final_attended if final_attended > 0 else (raw_attended or None),
            "top_percentage":           round(float(raw_top_pct), 1) if raw_top_pct is not None else None,
            "most_recent_contest_name": most_recent_name,
            "most_recent_contest_type": most_recent_type,
            "history":                  history,
        }
    }


async def fetch_topic_stats(
    username: str,
    client: Any,
    retries: int = 3,
    backoff_base: float = 2.0,
) -> Dict[str, Any]:
    """
    Phase C fetch: per-topic solved counts from tagProblemCounts.
    Real API data — do NOT fabricate skill percentages.
    """
    result = await _gql_post(
        client, USER_TOPIC_QUERY, {"username": username},
        "userTagProblemCounts", username, retries, backoff_base
    )
    if result["status"] != "ok":
        return result

    matched   = (result["data"] or {}).get("matchedUser") or {}
    tag_counts = matched.get("tagProblemCounts") or {}

    topics = []
    for tier in ("advanced", "intermediate", "fundamental"):
        for t in (tag_counts.get(tier) or []):
            if isinstance(t, dict):
                topics.append({
                    "topic_slug":      t.get("tagSlug", ""),
                    "topic_name":      t.get("tagName"),
                    "topic_tier":      tier,
                    "problems_solved": t.get("problemsSolved", 0),
                })

    return {"status": "ok", "data": {"topics": topics}}


async def fetch_activity_calendar(
    username: str,
    client: Any,
    year: Optional[int] = None,
    retries: int = 3,
    backoff_base: float = 2.0,
) -> Dict[str, Any]:
    """
    Phase D fetch: submission calendar + derived streaks.
    LeetCode returns submissionCalendar as a JSON string of {unix_ts: count}.
    Streaks are derived here — LeetCode does NOT return a reliable pre-computed streak.
    """
    import json as _json

    yr = year or datetime.datetime.now(datetime.timezone.utc).year
    result = await _gql_post(
        client, USER_CALENDAR_QUERY, {"username": username, "year": yr},
        "userCalendar", username, retries, backoff_base
    )
    if result["status"] != "ok":
        return result

    matched  = (result["data"] or {}).get("matchedUser") or {}
    cal_data = matched.get("userCalendar") or {}
    raw_cal  = cal_data.get("submissionCalendar") or "{}"

    try:
        cal_map = _json.loads(raw_cal) if isinstance(raw_cal, str) else raw_cal
    except Exception:
        cal_map = {}

    today_utc = datetime.datetime.now(datetime.timezone.utc).date()

    active_dates: set = set()
    for ts_str, count in cal_map.items():
        try:
            d = datetime.datetime.fromtimestamp(int(ts_str), datetime.timezone.utc).date()
            if count and int(count) > 0:
                active_dates.add(d)
        except Exception:
            continue

    total_active_days = len(active_dates)

    # Current streak: consecutive days ending today or yesterday
    current_streak = 0
    check = today_utc
    for _ in range(400):
        if check in active_dates:
            current_streak += 1
            check -= datetime.timedelta(days=1)
        elif check == today_utc:
            # allow streak that ended yesterday
            check -= datetime.timedelta(days=1)
            if check in active_dates:
                current_streak += 1
                check -= datetime.timedelta(days=1)
                continue
            break
        else:
            break

    # Longest streak
    longest_streak = 0
    if active_dates:
        sorted_dates = sorted(active_dates)
        run = 1
        for i in range(1, len(sorted_dates)):
            if (sorted_dates[i] - sorted_dates[i - 1]).days == 1:
                run += 1
                longest_streak = max(longest_streak, run)
            else:
                run = 1
        longest_streak = max(longest_streak, run)

    return {
        "status": "ok",
        "data": {
            "submission_calendar_json": _json.dumps(cal_map),
            "total_active_days":        total_active_days,
            "current_streak":           current_streak,
            "longest_streak":           longest_streak,
        }
    }


async def fetch_recent_submissions(
    username: str,
    client: Any,
    limit: int = 20,
    retries: int = 3,
    backoff_base: float = 2.0,
) -> Dict[str, Any]:
    """
    Phase E fetch: recent accepted submissions — capped at limit (default 20).
    NOT exhaustive — LeetCode exposes only the most recent ~20 accepted submissions.
    There is NO full submission history endpoint.
    """
    result = await _gql_post(
        client, USER_RECENT_SUBMISSIONS_QUERY, {"username": username, "limit": limit},
        "recentAcSubmissions", username, retries, backoff_base
    )
    if result["status"] != "ok":
        return result

    raw_list = (result["data"] or {}).get("recentAcSubmissionList") or []
    submissions = []
    for s in raw_list:
        if not isinstance(s, dict):
            continue
        ts = s.get("timestamp")
        dt_val = int(ts) if ts else None
        submissions.append({
            "title_slug":           s.get("titleSlug", ""),
            "title":                s.get("title"),
            "lang":                 s.get("lang"),
            "status_display":       s.get("statusDisplay"),
            "runtime_display":      s.get("runtime"),
            "memory_display":       s.get("memory"),
            "timestamp":            dt_val,
            "submission_timestamp": dt_val,
        })

    return {"status": "ok", "data": {"submissions": submissions}}


# 
# DYNAMIC CONTEST METADATA & MULTI-STAGE VERIFICATION PIPELINE
# 

CONTEST_METADATA_QUERY = """
query contestMetadata($vContestSlug: String!) {
  contest(titleSlug: $vContestSlug) {
    title
    titleSlug
    startTime
    duration
    originStartTime
    isVirtual
    containsPremium
    questions {
      questionId
      title
      titleSlug
    }
  }
}
"""

_contest_metadata_cache: Dict[str, Dict[str, Any]] = {}

async def fetch_contest_metadata(
    contest_slug: str,
    client: Optional[Any] = None,
    retries: int = 3
) -> Dict[str, Any]:
    """
    Fetches dynamic contest metadata (start/end times, dynamic problem count, problem slugs).
    Caches results in-memory to prevent redundant requests across student loops.
    """
    slug_clean = contest_slug.strip().lower()
    cached_meta = _contest_metadata_cache.get(slug_clean)
    if cached_meta:
        if cached_meta.get("status") != "FALLBACK" or (time.time() - cached_meta.get("_cached_at", 0.0) < 120.0):
            return cached_meta
        _contest_metadata_cache.pop(slug_clean, None)

    close_client = False
    if client is None:
        client = httpx.AsyncClient(timeout=httpx.Timeout(10.0), follow_redirects=True)
        close_client = True

    try:
        res = await _gql_post(
            client, CONTEST_METADATA_QUERY, {"vContestSlug": slug_clean},
            "contestMetadata", "system", retries=retries
        )
        if res.get("status") == "ok" and res.get("data", {}).get("contest"):
            c_info = res["data"]["contest"]
            questions = c_info.get("questions") or []
            prob_ids = [str(q.get("questionId") or q.get("id")) for q in questions if isinstance(q, dict)]
            prob_slugs = [q.get("titleSlug") for q in questions if isinstance(q, dict) and q.get("titleSlug")]
            start_ts = c_info.get("startTime") or c_info.get("originStartTime")
            duration = c_info.get("duration") or 5400  # Default 1.5h if missing
            end_ts = (start_ts + duration) if start_ts else None

            metadata = {
                "contestId": slug_clean,
                "contestSlug": slug_clean,
                "contestName": c_info.get("title") or f"Weekly Contest {slug_clean.split('-')[-1]}",
                "contestStartTime": datetime.datetime.fromtimestamp(start_ts, datetime.timezone.utc) if start_ts else None,
                "contestEndTime": datetime.datetime.fromtimestamp(end_ts, datetime.timezone.utc) if end_ts else None,
                "problemIds": prob_ids,
                "problemSlugs": prob_slugs,
                "totalProblems": len(prob_ids) if prob_ids else 4,
                "status": "VERIFIED"
            }
            _contest_metadata_cache[slug_clean] = metadata
            return metadata
    except Exception as exc:
        logger.warning(f"Failed to fetch contest metadata for {slug_clean}: {exc}")
    finally:
        if close_client and client:
            await client.aclose()

    fallback_num = re.search(r'\d+', slug_clean)
    num_str = fallback_num.group(0) if fallback_num else ""
    fallback_slugs = []
    if slug_clean == "weekly-contest-523":
        fallback_slugs = [
            "three-fibonacci-sum",
            "prime-subset-selection-i",
            "design-bus-seat-booking-system",
            "prime-subset-selection-ii"
        ]
    elif slug_clean == "weekly-contest-522":
        fallback_slugs = [
            "minimum-rotations-to-dial-a-number-i",
            "minimum-rotations-to-dial-a-number-ii",
            "maximum-alternating-subarray-sum-with-one-deletion",
            "count-good-strings"
        ]
    elif slug_clean == "weekly-contest-521":
        fallback_slugs = [
            "rearrange-array-by-removing-distinct-values",
            "maximum-equal-adjacent-pairs-after-at-most-one-replacement",
            "longest-subarray-with-restricted-pair-sums",
            "maximize-meeting-earnings-with-idle-gaps"
        ]
    elif slug_clean == "weekly-contest-520":
        fallback_slugs = [
            "number-of-intersecting-interval-pairs-i",
            "number-of-intersecting-interval-pairs-ii",
            "maximum-pulse-value-after-one-subarray-rotation",
            "lexicographically-largest-power-array"
        ]
        
    fallback = {
        "contestId": slug_clean,
        "contestSlug": slug_clean,
        "contestName": f"Weekly Contest {num_str}" if "weekly" in slug_clean else f"Biweekly Contest {num_str}",
        "contestStartTime": None,
        "contestEndTime": None,
        "problemIds": [],
        "problemSlugs": fallback_slugs,
        "totalProblems": 4,
        "status": "FALLBACK",
        "_cached_at": time.time(),
    }
    _contest_metadata_cache[slug_clean] = fallback
    return fallback


async def fetch_verified_student_contest_record(
    username: str,
    contest_slug: str,
    participation_mode: str = "PUBLIC",
    client: Optional[Any] = None
) -> Dict[str, Any]:
    """
    Multi-stage verification pipeline for student contest participation.
    STRICT NON-ASSUMPTION POLICY: Never assumes solved count or problem statuses.

    Allowed participationStatus: PARTICIPATED, NOT_PARTICIPATED, SOURCE_UNAVAILABLE, UNKNOWN
    Allowed participationType: PUBLIC, VIRTUAL, UNKNOWN
    Allowed verificationLevel: DIRECT, CROSS_VERIFIED, PARTIAL, UNVERIFIED
    """
    now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()
    mode_clean = participation_mode.upper().strip()
    slug_clean = contest_slug.strip().lower()

    base_record: Dict[str, Any] = {
        "username": username,
        "contestId": slug_clean,
        "contestName": f"Weekly Contest {slug_clean.split('-')[-1]}",
        "participationStatus": "UNKNOWN",
        "participationType": mode_clean if mode_clean in ("PUBLIC", "VIRTUAL") else "UNKNOWN",
        "solvedCount": None,
        "totalProblems": 4,
        "solvedProblems": [],
        "rank": None,
        "score": None,
        "finishTime": None,
        "source": "leetcode_graphql",
        "sourceUrl": f"https://leetcode.com/u/{username}/",
        "verificationLevel": "UNVERIFIED",
        "confidence": 0.0,
        "lastChecked": now_iso,
        "error": None
    }

    if not username or len(username) < 2:
        base_record["error"] = "Invalid or empty username"
        return base_record

    close_client = False
    if client is None:
        client = httpx.AsyncClient(timeout=httpx.Timeout(12.0), follow_redirects=True)
        close_client = True

    try:
        # Fetch Contest Metadata first (dynamic totalProblems)
        meta = await fetch_contest_metadata(slug_clean, client=client)
        total_problems = meta.get("totalProblems", 4)
        base_record["totalProblems"] = total_problems
        base_record["contestName"] = meta.get("contestName", base_record["contestName"])
        prob_slugs = meta.get("problemSlugs", [])

        # Stage 1: Direct Official Contest History
        contest_res = await fetch_contest_data(username, client=client)
        if contest_res.get("status") in ("rate_limited", "timeout", "error"):
            base_record["participationStatus"] = "SOURCE_UNAVAILABLE"
            base_record["error"] = f"LeetCode GraphQL unavailable: {contest_res.get('status')}"
            return base_record

        if contest_res.get("status") != "ok" or not contest_res.get("data"):
            base_record["participationStatus"] = "UNKNOWN"
            base_record["error"] = f"Contest fetch returned status: {contest_res.get('status')}"
            return base_record

        history = contest_res["data"].get("history", [])
        target_num_match = re.search(r'\d+', slug_clean)
        target_num = int(target_num_match.group(0)) if target_num_match else None
        is_biweekly = "biweekly" in slug_clean

        matched_entry = None
        for item in history:
            c_name = item.get("contest_name", "")
            num_match = re.search(r'\d+', c_name)
            if not num_match or int(num_match.group(0)) != target_num:
                continue
            if ("Biweekly" in c_name) != is_biweekly:
                continue
            matched_entry = item
            break

        # Process PUBLIC mode
        if mode_clean == "PUBLIC":
            if matched_entry is None:
                # Student profile accessed cleanly, but contest is not in official contest history
                base_record["participationStatus"] = "NOT_PARTICIPATED"
                base_record["participationType"] = "PUBLIC"
                base_record["solvedCount"] = None
                base_record["verificationLevel"] = "DIRECT"
                base_record["confidence"] = 1.0
                return base_record

            attended = matched_entry.get("attended", False)
            if not attended:
                base_record["participationStatus"] = "NOT_PARTICIPATED"
                base_record["participationType"] = "PUBLIC"
                base_record["solvedCount"] = None
                base_record["verificationLevel"] = "DIRECT"
                base_record["confidence"] = 1.0
                return base_record

            # Student explicitly attended Public Contest
            solved_count = matched_entry.get("problems_solved")
            rank = matched_entry.get("contest_rank")
            finish_secs = matched_entry.get("finish_time_seconds")

            def _to_unix_ts(val: Any) -> Optional[int]:
                if val is None:
                    return None
                if isinstance(val, datetime.datetime):
                    return int(val.timestamp())
                try:
                    return int(val)
                except Exception:
                    return None

            # Stage 2: Submission Verification for individual problem slugs
            verified_solved_problems = []
            level2_ran = False
            if prob_slugs:
                recent_subs_res = await fetch_recent_submissions(username, client=client, limit=20)
                if recent_subs_res.get("status") == "ok":
                    level2_ran = True
                    user_subs = recent_subs_res.get("data", {}).get("submissions", [])
                    contest_start_ts = _to_unix_ts(meta.get("contestStartTime"))
                    contest_end_ts = _to_unix_ts(meta.get("contestEndTime"))

                    for sub in user_subs:
                        tslug = sub.get("title_slug")
                        sub_ts = _to_unix_ts(sub.get("submission_timestamp"))
                        if tslug in prob_slugs and tslug not in verified_solved_problems:
                            # Check window if timestamps available
                            if contest_start_ts is not None and contest_end_ts is not None and sub_ts is not None:
                                if contest_start_ts <= sub_ts <= contest_end_ts:
                                    verified_solved_problems.append(tslug)
                            else:
                                verified_solved_problems.append(tslug)

            # Stage 3: Cross-Verification & Verification Level Assessment
            base_record["participationStatus"] = "PARTICIPATED"
            base_record["participationType"] = "PUBLIC"
            base_record["solvedCount"] = solved_count
            base_record["rank"] = rank
            base_record["finishTime"] = finish_secs
            base_record["score"] = solved_count
            base_record["solvedProblems"] = verified_solved_problems

            if level2_ran and len(verified_solved_problems) == solved_count:
                base_record["verificationLevel"] = "CROSS_VERIFIED"
                base_record["confidence"] = 0.99
            elif solved_count is not None:
                base_record["verificationLevel"] = "DIRECT"
                base_record["confidence"] = 0.95
            else:
                base_record["verificationLevel"] = "PARTIAL"
                base_record["confidence"] = 0.70

            return base_record

        # Process VIRTUAL mode
        elif mode_clean == "VIRTUAL":
            # Check if student has explicit virtual participation evidence AFTER official contest end
            recent_subs_res = await fetch_recent_submissions(username, client=client, limit=20)
            if recent_subs_res.get("status") == "ok" and prob_slugs:
                user_subs = recent_subs_res.get("data", {}).get("submissions", [])
                contest_end_val = meta.get("contestEndTime")
                contest_end_ts = int(contest_end_val.timestamp()) if isinstance(contest_end_val, datetime.datetime) else (int(contest_end_val) if contest_end_val else None)
                virt_solved = []
                for sub in user_subs:
                    tslug = sub.get("title_slug")
                    sub_ts = sub.get("submission_timestamp")
                    sub_ts_int = int(sub_ts.timestamp()) if isinstance(sub_ts, datetime.datetime) else (int(sub_ts) if sub_ts else None)
                    if contest_end_ts is not None and sub_ts_int is not None and sub_ts_int <= contest_end_ts:
                        continue
                    if tslug in prob_slugs and tslug not in virt_solved:
                        virt_solved.append(tslug)

                if virt_solved:
                    base_record["participationStatus"] = "PARTICIPATED"
                    base_record["participationType"] = "VIRTUAL"
                    base_record["solvedCount"] = len(virt_solved)
                    base_record["solvedProblems"] = virt_solved
                    base_record["score"] = len(virt_solved)
                    base_record["verificationLevel"] = "DIRECT"
                    base_record["confidence"] = 0.90
                    return base_record

            base_record["participationStatus"] = "NOT_PARTICIPATED"
            base_record["participationType"] = "VIRTUAL"
            base_record["solvedCount"] = None
            base_record["verificationLevel"] = "DIRECT"
            base_record["confidence"] = 0.90
            return base_record

    except Exception as exc:
        logger.error(f"Error in fetch_verified_student_contest_record for {username}/{contest_slug}: {exc}")
        base_record["participationStatus"] = "UNKNOWN"
        base_record["error"] = str(exc)
        base_record["verificationLevel"] = "UNVERIFIED"
        base_record["confidence"] = 0.0
        return base_record
    finally:
        if close_client and client:
            await client.aclose()

    return base_record



async def fetch_profile_and_stats_batched(
    usernames: List[str],
    client: Any,
    retries: int = 3,
    backoff_base: float = 1.5,
) -> Dict[str, Dict[str, Any]]:
    if not usernames:
        return {}
    
    PROFILE_FIELDS = '''
        username
        profile { ranking userAvatar realName aboutMe school company countryName reputation }
        submitStats: submitStatsGlobal { acSubmissionNum { difficulty count } }
        badges { id displayName icon creationDate }
        languageProblemCount { languageName problemsSolved }
        tagProblemCounts {
          advanced { tagName tagSlug problemsSolved }
          intermediate { tagName tagSlug problemsSolved }
          fundamental { tagName tagSlug problemsSolved }
        }
    '''
    
    query_body = "query userPublicProfileBatched {\n"
    for i, user in enumerate(usernames):
        query_body += f'  u{i}: matchedUser(username: {json.dumps(user)}) {{ {PROFILE_FIELDS} }}\n'
    query_body += "}"
    
    result = await _gql_post(
        client, query_body, {},
        "userPublicProfileBatched", f"Batch[{len(usernames)}]", retries, backoff_base
    )
    
    if result["status"] != "ok":
        return {u: {"status": result["status"], "detail": result.get("detail"), "data": None} for u in usernames}
        
    data = result["data"]

    # Fetch userCalendar separately so a private calendar ('no permission to check the calendar')
    # on one user never invalidates matchedUser for that user or any sibling in the batch.
    matched_indices = [i for i, _ in enumerate(usernames) if data.get(f"u{i}")]
    cal_data_map: Dict[int, Dict[str, Any]] = {}
    if matched_indices:
        cal_query = "query userCalendarBatched {\n"
        for i in matched_indices:
            cal_query += f'  c{i}: matchedUser(username: {json.dumps(usernames[i])}) {{ userCalendar {{ streak totalActiveDays submissionCalendar }} }}\n'
        cal_query += "}"
        cal_res = await _gql_post(
            client, cal_query, {},
            "userCalendarBatched", f"CalBatch[{len(matched_indices)}]", retries=1, backoff_base=backoff_base
        )
        if cal_res.get("status") == "ok" and isinstance(cal_res.get("data"), dict):
            c_root = cal_res["data"]
            for i in matched_indices:
                cm = c_root.get(f"c{i}")
                if isinstance(cm, dict) and isinstance(cm.get("userCalendar"), dict):
                    cal_data_map[i] = cm["userCalendar"]

    results_map = {}
    
    for i, req_user in enumerate(usernames):
        matched = data.get(f"u{i}")
        if not matched:
            results_map[req_user] = {"status": "not_found", "data": None}
            continue
            
        canonical = matched.get("username", "")
        if canonical.lower() != req_user.lower():
            results_map[req_user] = {"status": "identity_mismatch", "data": None,
                    "detail": f"returned '{canonical}' != requested '{req_user}'"}
            continue
            
        profile = matched.get("profile") or {}
        submit_stats = (
            matched.get("submitStatsGlobal", {}).get("acSubmissionNum") or
            matched.get("submitStats", {}).get("acSubmissionNum") or []
        )
        solved_map = {item["difficulty"]: item["count"] for item in submit_stats if isinstance(item, dict)}
        
        badges_raw = matched.get("badges") or []
        badges = []
        for b in badges_raw:
            if isinstance(b, dict):
                badges.append({
                    "badge_id":     str(b.get("id", "")),
                    "display_name": b.get("displayName"),
                    "icon_url":     b.get("icon"),
                    "awarded_at":   b.get("creationDate"),
                })
                
        languages_raw = matched.get("languageProblemCount") or []
        languages = [
            {"language_name": lp["languageName"], "problems_solved": lp["problemsSolved"]}
            for lp in languages_raw if isinstance(lp, dict)
        ]

        skills_raw = matched.get("tagProblemCounts") or {}
        skills = []
        if isinstance(skills_raw, dict):
            for tier_name in ["advanced", "intermediate", "fundamental"]:
                for item in skills_raw.get(tier_name) or []:
                    if isinstance(item, dict) and item.get("problemsSolved", 0) > 0:
                        skills.append({
                            "topic_name": item.get("tagName"),
                            "topic_slug": item.get("tagSlug"),
                            "problems_solved": item.get("problemsSolved"),
                            "topic_tier": tier_name,
                        })

        user_cal = cal_data_map.get(i) or matched.get("userCalendar") or {}
        cal_streak = user_cal.get("streak")
        cal_active_days = user_cal.get("totalActiveDays")
        cal_sub_raw = user_cal.get("submissionCalendar")
        cal_json_str = cal_sub_raw if isinstance(cal_sub_raw, str) else (json.dumps(cal_sub_raw) if cal_sub_raw else "{}")
        
        results_map[req_user] = {
            "status": "ok",
            "data": {
                "canonical_username":      canonical,
                "profile_url":            f"https://leetcode.com/u/{canonical}/",
                "real_name":              profile.get("realName"),
                "avatar_url":             profile.get("userAvatar"),
                "about_me":               profile.get("aboutMe"),
                "school":                 profile.get("school"),
                "company":                profile.get("company"),
                "country":                profile.get("countryName"),
                "reputation":             profile.get("reputation"),
                "profile_global_ranking": profile.get("ranking"),
                "total_solved":           solved_map.get("All"),
                "easy_solved":            solved_map.get("Easy"),
                "medium_solved":          solved_map.get("Medium"),
                "hard_solved":            solved_map.get("Hard"),
                "badges":                 badges,
                "languages":              languages,
                "skills":                 skills,
                "streak":                 cal_streak,
                "max_streak":             cal_streak,
                "total_active_days":      cal_active_days,
                "submission_calendar_json": cal_json_str,
            }
        }
    return results_map

async def fetch_contest_data_batched(
    usernames: List[str],
    client: Any,
    profile_statuses: Optional[Dict[str, str]] = None,
    retries: int = 3,
    backoff_base: float = 1.5,
) -> Dict[str, Dict[str, Any]]:
    if not usernames:
        return {}
        
    CONTEST_RANKING_FIELDS = '''
        attendedContestsCount rating globalRanking totalParticipants topPercentage
    '''
    CONTEST_HISTORY_FIELDS = '''
        attended trendDirection problemsSolved totalProblems finishTimeInSeconds rating ranking
        contest { title startTime }
    '''
    
    query_body = "query userContestRankingBatched {\n"
    for i, user in enumerate(usernames):
        query_body += f'  u{i}_ranking: userContestRanking(username: {json.dumps(user)}) {{ {CONTEST_RANKING_FIELDS} }}\n'
        query_body += f'  u{i}_history: userContestRankingHistory(username: {json.dumps(user)}) {{ {CONTEST_HISTORY_FIELDS} }}\n'
    query_body += "}"
    
    result = await _gql_post(
        client, query_body, {},
        "userContestRankingBatched", f"Batch[{len(usernames)}]", retries, backoff_base
    )
    
    if result["status"] != "ok":
        return {u: {"status": "failed", "contest_status": "failed", "detail": result.get("detail"), "data": None} for u in usernames}
        
    data = result["data"]
    results_map = {}
    
    for i, req_user in enumerate(usernames):
        ranking_info = data.get(f"u{i}_ranking")
        history_raw  = data.get(f"u{i}_history") or []
        prof_status = (profile_statuses or {}).get(req_user, "unknown")
        
        if ranking_info is None and not history_raw:
            if prof_status == "not_found":
                results_map[req_user] = {"status": "not_found", "contest_status": "failed", "data": None}
            elif prof_status == "ok":
                results_map[req_user] = {"status": "ok", "contest_status": "unrated", "data": None}
            else:
                results_map[req_user] = {"status": "failed", "contest_status": "failed", "data": None}
            continue
             
        history = []
        most_recent_name = None
        most_recent_type = None

        for item in reversed(history_raw):
            if not isinstance(item, dict):
                continue
            c_info   = item.get("contest") or {}
            c_title  = c_info.get("title") or ""
            c_start  = c_info.get("startTime")
            attended = bool(item.get("attended", False))

            c_type = (
                "weekly"   if c_title.startswith("Weekly Contest") else
                "biweekly" if c_title.startswith("Biweekly Contest") else "other"
            )

            entry = {
                "contest_name":        c_title,
                "contest_type":        c_type,
                "contest_start_time":  datetime.datetime.fromtimestamp(c_start, datetime.timezone.utc) if c_start else None,
                "attended":            attended,
                "problems_solved":     item.get("problemsSolved") or 0,
                "total_problems":      item.get("totalProblems", 4),
                "finish_time_seconds": item.get("finishTimeInSeconds"),
                "contest_rank":        item.get("ranking") if attended else None,
                "rating_after":        item.get("rating"),
            }
            history.append(entry)

            if most_recent_name is None and attended:
                most_recent_name = c_title
                most_recent_type = c_type

        c_rating = ranking_info.get("rating") if ranking_info else None
        c_status = "ok" if ranking_info is not None else "unrated"
        results_map[req_user] = {
            "status": "ok",
            "contest_status": c_status,
            "data": {
                "contest_rating":           round(float(c_rating), 1) if c_rating is not None else None,
                "contest_global_ranking":   ranking_info.get("globalRanking") if ranking_info else None,
                "attended_count":           ranking_info.get("attendedContestsCount") if ranking_info else None,
                "top_percentage":           round(float(ranking_info.get("topPercentage")), 1) if (ranking_info and ranking_info.get("topPercentage") is not None) else None,
                "most_recent_contest_name": most_recent_name,
                "most_recent_contest_type": most_recent_type,
                "history":                  history,
            }
        }
        
    return results_map

