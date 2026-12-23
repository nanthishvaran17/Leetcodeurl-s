from typing import Dict, Any, List, Optional
from sqlalchemy.orm import Session
from backend.models import Student, WeeklyStudentProgress, LeetCodeTopicStats


# Exact canonical LeetCode DSA tags (strict 1:1 singular/plural aliases only — never merge unrelated tags)
FOUNDATIONAL_DSA_TAGS = [
    ("Arrays", ("array", "arrays")),
    ("Strings", ("string", "strings")),
    ("Hash Table", ("hash-table", "hash table")),
    ("Two Pointers", ("two-pointers", "two pointers")),
    ("Binary Search", ("binary-search", "binary search")),
    ("Trees", ("tree", "trees")),
    ("Graph Theory", ("graph", "graphs", "graph theory")),
    ("Dynamic Programming", ("dynamic-programming", "dynamic programming")),
    ("Greedy", ("greedy",)),
    ("Backtracking", ("backtracking",)),
]

EXTENDED_DSA_TAGS = [
    ("Sliding Window", ("sliding-window", "sliding window")),
    ("Stack", ("stack",)),
    ("Queue", ("queue",)),
    ("Linked List", ("linked-list", "linked list")),
    ("Bit Manipulation", ("bit-manipulation", "bit manipulation")),
    ("Union-Find", ("union-find", "union find")),
    ("Trie", ("trie",)),
    ("Monotonic Stack", ("monotonic-stack", "monotonic stack")),
    ("Shortest Path", ("shortest-path", "shortest path")),
    ("Topological Sort", ("topological-sort", "topological sort")),
    ("Segment Tree", ("segment-tree", "segment tree")),
    ("Divide and Conquer", ("divide-and-conquer", "divide and conquer")),
    ("Heap (Priority Queue)", ("heap-priority-queue", "heap (priority queue)")),
]


def build_authentic_topic_insights(
    *,
    total_solved: int,
    easy_solved: int,
    medium_solved: int,
    hard_solved: int,
    contest_rating: Optional[int],
    topic_rows: List[LeetCodeTopicStats],
) -> Dict[str, Any]:
    """Builds zero-fabrication topic & difficulty guidance from verified LeetCodeTopicStats rows."""
    if total_solved >= 300 or (contest_rating and contest_rating >= 1600):
        trajectory = "High Performance Growth"
    elif total_solved >= 150 or (contest_rating and contest_rating >= 1450):
        trajectory = "Steady Upward Progress"
    elif total_solved >= 50:
        trajectory = "Consistent Momentum"
    else:
        trajectory = "Foundational Phase"

    if not topic_rows:
        return {
            "trajectory": trajectory,
            "focus_areas": [],
            "focus_area_details": [],
            "strongest_topics": [],
            "difficulty_focus": "",
            "recommendation": "Topic telemetry has not been synced yet for this student.",
            "is_live_verified": False,
            "synced_topic_count": 0,
            "topics_updated_at": None,
        }

    topic_count_map: Dict[str, int] = {}
    latest_ts = None
    active_topic_count = 0
    for t in topic_rows:
        cnt = int(t.problems_solved or 0)
        if cnt > 0:
            active_topic_count += 1
        row_ts = getattr(t, "fetched_at", None) or getattr(t, "created_at", None)
        if row_ts and (latest_ts is None or row_ts > latest_ts):
            latest_ts = row_ts
        for key in (t.topic_name, t.topic_slug):
            if key:
                k_norm = key.strip().lower()
                topic_count_map[k_norm] = max(topic_count_map.get(k_norm, 0), cnt)

    # Evaluate exact canonical foundational topics (always) + synced extended DSA tags (> 0)
    candidate_coverage = [
        {
            "topic": label,
            "solved": max((topic_count_map.get(alias, 0) for alias in aliases), default=0),
        }
        for label, aliases in FOUNDATIONAL_DSA_TAGS
    ]
    for label, aliases in EXTENDED_DSA_TAGS:
        solved_val = max((topic_count_map.get(alias, 0) for alias in aliases), default=0)
        if solved_val > 0:
            candidate_coverage.append({"topic": label, "solved": solved_val})

    ranked_gaps = sorted(candidate_coverage, key=lambda item: (item["solved"], item["topic"]))
    focus_area_details = ranked_gaps[:4]
    focus_areas = [item["topic"] for item in focus_area_details]
    strongest_topics = [
        item for item in sorted(candidate_coverage, key=lambda item: (-item["solved"], item["topic"]))
        if item["solved"] > 0
    ][:3]

    difficulty_focus = ""
    if total_solved > 0:
        med_pct = round((medium_solved / total_solved) * 100)
        if total_solved < 80:
            difficulty_focus = f"Build problem-solving breadth on Easy/Medium fundamentals ({easy_solved} Easy, {medium_solved} Medium)."
        elif medium_solved < easy_solved:
            difficulty_focus = f"Shift practice toward Medium problems ({med_pct}% Medium vs {easy_solved} Easy) for interview readiness."
        elif hard_solved < max(10, int(total_solved * 0.12)):
            difficulty_focus = f"Strong Medium base ({medium_solved} Medium); add Hard & contest Q3/Q4 problems ({hard_solved} Hard solved)."
        else:
            difficulty_focus = f"Balanced difficulty spread ({easy_solved}E / {medium_solved}M / {hard_solved}H); focus on timed contest speed."

    w1, w2 = focus_area_details[0], focus_area_details[1]
    strength_note = (
        f" Strongest coverage: {strongest_topics[0]['topic']} ({strongest_topics[0]['solved']})."
        if strongest_topics else ""
    )
    rating_note = f" Verified contest rating: {contest_rating}." if contest_rating is not None else ""
    recommendation = (
        f"Lowest verified coverage is in {w1['topic']} ({w1['solved']} solved) and {w2['topic']} ({w2['solved']} solved). "
        f"{difficulty_focus}{strength_note}{rating_note}".strip()
    )

    return {
        "trajectory": trajectory,
        "focus_areas": focus_areas,
        "focus_area_details": focus_area_details,
        "strongest_topics": strongest_topics,
        "difficulty_focus": difficulty_focus,
        "recommendation": recommendation,
        "is_live_verified": True,
        "synced_topic_count": active_topic_count,
        "topics_updated_at": latest_ts.isoformat() if latest_ts else None,
    }

def calculate_student_risk_profile(db: Session, student: Student) -> Dict[str, Any]:
    """
    Calculates dynamic risk level, engagement score (0-100), and intervention recommendation for a student.
    Risk Levels:
      - 'EXCELLENT'  : High problem output, high streak, active
      - 'CONSISTENT' : Meeting weekly targets consistently
      - 'NEEDS_ATTENTION': Low progress in past 2 weeks
      - 'AT_RISK'    : Zero progress in past 3 weeks or < 10 total solved
      - 'CRITICAL'   : Profile unlinked, missing, or persistent 0 progress for > 4 weeks
    """
    stats = student.stats
    if not stats or stats.sync_status != "success":
        status_upper = (stats.status if stats else "").upper()
        if "MISSING" in status_upper or "INVALID" in status_upper or "NOT FOUND" in status_upper:
            return {
                "risk_level": "CRITICAL",
                "engagement_score": 0.0,
                "reason": f"Invalid/missing LeetCode profile URL ({stats.status if stats else 'UNCONFIGURED'}).",
                "recommended_action": "Require student to submit verified LeetCode profile link immediately."
            }
        return {
            "risk_level": "NEEDS_ATTENTION",
            "engagement_score": 20.0,
            "reason": "Profile fetch pending or stats unavailable.",
            "recommended_action": "Trigger manual profile refresh to verify active status."
        }

    total = stats.total_solved or 0
    easy = stats.easy_solved or 0
    med = stats.medium_solved or 0
    hard = stats.hard_solved or 0

    # Fetch recent progress records
    progress_records = db.query(WeeklyStudentProgress).filter(
        WeeklyStudentProgress.student_id == student.id
    ).order_by(WeeklyStudentProgress.id.desc()).limit(4).all()

    weekly_progresses = [p.weekly_progress for p in progress_records] if progress_records else [0]
    avg_recent_progress = sum(weekly_progresses) / max(1, len(weekly_progresses))
    recent_streak = progress_records[0].streak_count if progress_records else 0

    # Compute Engagement Score (0 to 100)
    total_score = min(40.0, (total / 250.0) * 40.0)
    velocity_score = min(30.0, (avg_recent_progress / 10.0) * 30.0)
    streak_score = min(20.0, (recent_streak / 10.0) * 20.0)
    diff_score = 10.0 if (med + hard) > 0 else (5.0 if easy > 0 else 0.0)

    engagement_score = round(total_score + velocity_score + streak_score + diff_score, 1)

    # Classify Risk Level
    if total < 10 or (len(weekly_progresses) >= 3 and sum(weekly_progresses[:3]) == 0):
        risk_level = "CRITICAL"
        reason = "Severe inactivity (< 10 total problems or zero progress over past 3 weeks)."
        action = "Schedule 1-on-1 mentor intervention session; assign mandatory DSA foundation modules."
    elif avg_recent_progress < 2.0 or engagement_score < 40.0:
        risk_level = "AT_RISK"
        reason = "Low problem-solving velocity (< 2 problems/week avg)."
        action = "Issue weekly target reminder and review daily practice habits."
    elif avg_recent_progress < 5.0 or engagement_score < 65.0:
        risk_level = "NEEDS_ATTENTION"
        reason = "Moderate engagement; steady but needs acceleration towards medium/hard problems."
        action = "Encourage participation in Sunday contests and medium-level problem sets."
    elif engagement_score >= 85.0:
        risk_level = "EXCELLENT"
        reason = "Outstanding consistency and high problem-solving output."
        action = "Nominate for Top Solver Spotlight and peer mentor leadership."
    else:
        risk_level = "CONSISTENT"
        reason = "Consistent problem-solving trajectory meeting college baseline expectations."
        action = "Maintain regular practice and track contest rating improvement."

    return {
        "risk_level": risk_level,
        "engagement_score": engagement_score,
        "reason": reason,
        "recommended_action": action,
        "avg_recent_progress": round(avg_recent_progress, 1),
        "total_solved": total,
        "streak_count": recent_streak
    }

def get_student_insights(db: Session, student_id: int) -> Dict[str, Any]:
    """
    Analyzes verified student stats & LeetCodeTopicStats to recommend weak topic focus areas.
    """
    student = db.query(Student).filter(Student.id == student_id).first()
    if not student or not student.stats:
        return {
            "focus_areas": [],
            "focus_area_details": [],
            "strongest_topics": [],
            "trajectory": "PENDING",
            "recommendation": "Profile statistics are not synced yet.",
            "is_live_verified": False,
            "synced_topic_count": 0,
            "risk_profile": {
                "risk_level": "NEEDS_ATTENTION",
                "engagement_score": 0.0,
                "reason": "No profile stats.",
                "recommended_action": "Verify profile URL."
            }
        }

    easy = student.stats.easy_solved or 0
    med = student.stats.medium_solved or 0
    hard = student.stats.hard_solved or 0
    total = student.stats.total_solved or 0
    cr_raw = student.stats.contest_rating
    contest_rating = int(round(float(cr_raw))) if cr_raw and float(cr_raw) > 0 else None

    topic_rows = (
        db.query(LeetCodeTopicStats)
        .filter(LeetCodeTopicStats.student_id == student.id)
        .order_by(LeetCodeTopicStats.problems_solved.desc())
        .all()
    )
    authentic = build_authentic_topic_insights(
        total_solved=total,
        easy_solved=easy,
        medium_solved=med,
        hard_solved=hard,
        contest_rating=contest_rating,
        topic_rows=topic_rows,
    )

    records = db.query(WeeklyStudentProgress).filter(
        WeeklyStudentProgress.student_id == student_id
    ).order_by(WeeklyStudentProgress.id.desc()).limit(3).all()

    if records:
        recent_prog = [r.weekly_progress for r in records]
        avg_prog = sum(recent_prog) / len(recent_prog)
        if avg_prog >= 5:
            trajectory = "ACCELERATING"
        elif avg_prog > 0:
            trajectory = "STABLE"
        else:
            trajectory = "SLACKING"
    else:
        trajectory = authentic["trajectory"]

    risk_profile = calculate_student_risk_profile(db, student)

    return {
        **authentic,
        "trajectory": trajectory,
        "risk_profile": risk_profile,
    }
