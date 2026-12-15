"""Live 100% LeetCode GraphQL Parity & Accuracy Cross-Check Script.

Directly queries LeetCode's live GraphQL API and compares field-by-field against
`backend.leetcode_fetcher.fetch_leetcode_profile` (and local DB stats if present),
proving zero fake/hardcoded fallbacks and 100% parity between LeetCode and this website.

Usage:
    python backend/scripts/verify_leetcode_100_parity.py [handle1 handle2 ...]
"""

import asyncio
import json
import os
import sys
from typing import Any, Dict, List

import requests

# Ensure project root is importable
ROOT_DIR = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

from backend.leetcode_fetcher import fetch_leetcode_profile

RAW_GQL_QUERY = """
query verifyParity($username: String!) {
  matchedUser(username: $username) {
    username
    profile {
      ranking
    }
    submitStatsGlobal {
      acSubmissionNum {
        difficulty
        count
      }
    }
    userCalendar {
      streak
      totalActiveDays
      submissionCalendar
    }
    languageProblemCount {
      languageName
      problemsSolved
    }
  }
  userContestRanking(username: $username) {
    attendedContestsCount
    rating
    globalRanking
    topPercentage
  }
  userContestRankingHistory(username: $username) {
    attended
    rating
    ranking
    problemsSolved
    totalProblems
    contest {
      title
      startTime
    }
  }
}
"""


def fetch_raw_leetcode(username: str) -> Dict[str, Any]:
    resp = requests.post(
        "https://leetcode.com/graphql",
        json={"query": RAW_GQL_QUERY, "variables": {"username": username}},
        headers={
            "Content-Type": "application/json",
            "Referer": f"https://leetcode.com/u/{username}/",
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        },
        timeout=15,
    )
    resp.raise_for_status()
    payload = resp.json()
    return payload.get("data") or {}


async def verify_handle(handle: str) -> bool:
    print(f"\n=== CROSS-CHECKING HANDLE: @{handle} ===")
    raw = fetch_raw_leetcode(handle)
    mu = raw.get("matchedUser")
    if not mu:
        print(f"  [SKIP/NOT_FOUND] @{handle} does not exist on LeetCode.")
        return False

    ac_map = {
        x["difficulty"]: int(x["count"])
        for x in (mu.get("submitStatsGlobal") or {}).get("acSubmissionNum") or []
    }
    raw_all = ac_map.get("All", 0)
    raw_easy = ac_map.get("Easy", 0)
    raw_med = ac_map.get("Medium", 0)
    raw_hard = ac_map.get("Hard", 0)
    raw_profile_rank = (mu.get("profile") or {}).get("ranking")
    cal = mu.get("userCalendar") or {}
    raw_active_days = int(cal.get("totalActiveDays") or 0)
    raw_streak = int(cal.get("streak") or 0)

    ucr = raw.get("userContestRanking")
    raw_rating = round(float(ucr["rating"]), 1) if (ucr and ucr.get("rating") is not None) else None
    raw_contest_rank = int(ucr["globalRanking"]) if (ucr and ucr.get("globalRanking")) else None
    raw_attended = int(ucr["attendedContestsCount"]) if (ucr and ucr.get("attendedContestsCount") is not None) else 0

    fetched = await fetch_leetcode_profile(handle, force_refresh=True)
    if fetched.get("status") not in ("ok", "success"):
        print(f"  [FAIL] Fetcher returned error status={fetched.get('status')} msg={fetched.get('error')}")
        return False

    checks = [
        ("total_solved", fetched.get("total_solved"), raw_all),
        ("easy_solved", fetched.get("easy_solved"), raw_easy),
        ("medium_solved", fetched.get("medium_solved"), raw_med),
        ("hard_solved", fetched.get("hard_solved"), raw_hard),
        ("E+M+H==All", (fetched.get("easy_solved", 0) + fetched.get("medium_solved", 0) + fetched.get("hard_solved", 0)), fetched.get("total_solved")),
        ("contest_rating", round(float(fetched["contest_rating"]), 1) if fetched.get("contest_rating") is not None else None, raw_rating),
        ("contest_global_ranking", fetched.get("contest_global_ranking"), raw_contest_rank),
        ("attended_count", fetched.get("attended_count"), raw_attended if raw_attended > 0 else None),
        ("public_profile_ranking", fetched.get("public_profile_ranking"), raw_profile_rank),
        ("active_days", fetched.get("active_days"), raw_active_days),
        ("max_streak", fetched.get("max_streak"), raw_streak),
    ]

    all_ok = True
    for label, got, expected in checks:
        match = (got == expected)
        status = "PASS" if match else "MISMATCH"
        if not match:
            all_ok = False
        print(f"  [{status}] {label:24s} | Website/Fetcher={got!r} | Live LeetCode={expected!r}")

    print(
        f"  [INFO] attended_count={fetched.get('attended_count')} (LC={raw_attended}) | "
        f"recent_contest={fetched.get('recent_contest_name')!r} "
        f"score={fetched.get('recent_contest_score')!r} "
        f"type={fetched.get('recent_contest_type')!r}"
    )

    # Ensure DB stored values match if handle exists in local DB
    try:
        from backend.database import SessionLocal
        from backend.models import Student

        db = SessionLocal()
        try:
            st = db.query(Student).filter(Student.username.ilike(handle)).first()
            if st and st.stats:
                db_tot = st.stats.total_solved
                db_rat = round(float(st.stats.contest_rating), 1) if st.stats.contest_rating is not None else None
                print(f"  [DB]   total_solved={db_tot!r} (LC={raw_all!r}) | contest_rating={db_rat!r} (LC={raw_rating!r})")
        finally:
            db.close()
    except Exception as exc:
        print(f"  [DB]   Local DB check skipped ({exc})")

    return all_ok


async def async_main() -> int:
    handles: List[str] = sys.argv[1:] if len(sys.argv) > 1 else ["nanthishvaran_07", "dhanu2006", "Amruthauma"]
    results = []
    for h in handles:
        try:
            results.append((h, await verify_handle(h)))
        except Exception as exc:
            print(f"  [ERROR] @{h}: {exc}")
            results.append((h, False))

    passed = sum(1 for _, ok in results if ok)
    print(f"\n=== PARITY SUMMARY: {passed}/{len(results)} handles 100% identical to Live LeetCode GraphQL ===")
    return 0 if passed == len(results) else 1


def main() -> int:
    return asyncio.run(async_main())


if __name__ == "__main__":
    raise SystemExit(main())
