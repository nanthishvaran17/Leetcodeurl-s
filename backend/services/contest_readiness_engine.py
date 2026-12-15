"""
Contest Readiness Engine & Coding Consistency Intelligence
Calculates Contest Readiness %, speed, accuracy, Medium/Hard progress,
Consistency score, active days (e.g. 27/30), streak metrics, and Digital Coding Profile.
"""

from typing import Dict, Any
from sqlalchemy.orm import Session
from backend.models import Student, WeeklyStudentProgress
from backend.services.skill_mapping_engine import calculate_student_skill_map

def calculate_contest_readiness(db: Session, student: Student) -> Dict[str, Any]:
    """
    Computes Contest Readiness Score (0-100), Speed %, Accuracy %, Medium %, Hard %,
    Consistency %, Readiness Status, and actionable contest preparation advice.
    """
    stats = student.stats
    if not stats or (stats.total_solved or 0) == 0:
        return {
            "contest_readiness_score": 0.0,
            "speed_score": 0.0,
            "accuracy_score": 0.0,
            "medium_problems_pct": 0.0,
            "hard_problems_pct": 0.0,
            "consistency_pct": 0.0,
            "status": "NOT_READY",
            "recommendation": "Configure valid LeetCode profile and solve foundation problems to calculate contest readiness."
        }

    total = stats.total_solved or 0
    med = stats.medium_solved or 0
    hard = stats.hard_solved or 0
    active_days = stats.active_days or 0

    # 1. Component Metrics (derived strictly from actual solved/active stats)
    accuracy_score = round(min(100.0, float(stats.acceptance_rate)) if getattr(stats, "acceptance_rate", None) else min(100.0, ((med + hard) / float(max(1, total))) * 100.0), 1)
    speed_score = round(min(100.0, (med * 0.6 + hard * 1.5)), 1)

    medium_pct = round(min(100.0, (med / float(max(1, total))) * 100.0), 1)
    hard_pct = round(min(100.0, (hard / float(max(1, total))) * 100.0), 1)

    consistency_pct = round(min(100.0, (active_days / 30.0) * 100.0) if active_days > 0 else min(100.0, (total / 180.0) * 100.0), 1)

    # 2. Overall Readiness Score
    readiness_score = round(
        (speed_score * 0.25) +
        (accuracy_score * 0.25) +
        (medium_pct * 0.25) +
        (hard_pct * 0.15) +
        (consistency_pct * 0.10),
        1
    )
    readiness_score = min(100.0, max(0.0, readiness_score))

    # 3. Readiness Status & Recommendation
    if readiness_score >= 80.0:
        status = "READY"
        rec = f"Solve 3 Medium {student.skill_profile.weak_areas[0] if hasattr(student, 'skill_profile') and student.skill_profile and student.skill_profile.weak_areas else 'Graph'} problems before the next Sunday contest."
    elif readiness_score >= 60.0:
        status = "MODERATE_READINESS"
        rec = "Focus on solving Q1 and Q2 within first 35 minutes of contest session."
    else:
        status = "NEEDS_PREPARATION"
        rec = "Complete 5 Easy and 3 Medium foundation problems prior to entering contest."

    return {
        "contest_readiness_score": readiness_score,
        "speed_score": speed_score,
        "accuracy_score": accuracy_score,
        "medium_problems_pct": medium_pct,
        "hard_problems_pct": hard_pct,
        "consistency_pct": consistency_pct,
        "status": status,
        "recommendation": rec
    }

def calculate_coding_consistency(db: Session, student: Student) -> Dict[str, Any]:
    """
    Measures sustainable learning behavior (Active Days, Streak, Weekly Average).
    """
    stats = student.stats
    active_days = int(stats.active_days) if (stats and stats.active_days) else 0
    max_streak = int(stats.max_streak) if (stats and stats.max_streak) else 0

    # Weekly Progress records
    records = db.query(WeeklyStudentProgress).filter(
        WeeklyStudentProgress.student_id == student.id
    ).order_by(WeeklyStudentProgress.id.desc()).limit(4).all()

    weekly_solved = [r.weekly_progress for r in records] if records else []
    weekly_avg = round(sum(weekly_solved) / float(len(weekly_solved)), 1) if weekly_solved else 0.0

    inactive_periods = len([w for w in weekly_solved if w == 0])

    consistency_score = round(min(100.0, (min(30, active_days) / 30.0) * 70.0 + (min(10.0, weekly_avg) / 10.0) * 30.0), 1) if (active_days > 0 or weekly_avg > 0) else 0.0

    return {
        "consistency_score": consistency_score,
        "active_days_label": f"{min(30, active_days)}/30",
        "active_days_count": min(30, active_days),
        "longest_streak_days": max_streak,
        "weekly_average_problems": weekly_avg,
        "inactive_periods_count": inactive_periods
    }

def get_digital_coding_profile(db: Session, student: Student) -> Dict[str, Any]:
    """
    Assembles comprehensive Digital Coding Profile for student dashboard view.
    """
    skill_map = calculate_student_skill_map(db, student)
    readiness = calculate_contest_readiness(db, student)
    consistency = calculate_coding_consistency(db, student)

    return {
        "student_id": student.id,
        "name": student.name,
        "reg_no": student.reg_no,
        "department": student.department.name if student.department else "General",
        "department_code": student.department.code if student.department else "GEN",
        "year_level": student.year_level,
        "overall_score": skill_map["overall_score"],
        "contest_skill": skill_map["contest_skill"],
        "dsa_skill": skill_map["dsa_skill"],
        "consistency_score": consistency["consistency_score"],
        "growth_rate_pct": skill_map["growth_rate_pct"],
        "current_level": skill_map["current_level"],
        "next_recommended_skill": skill_map["next_recommended_skill"],
        "strong_areas": skill_map["strong_areas"],
        "weak_areas": skill_map["weak_areas"],
        "dsa_topic_scores": skill_map["dsa_topic_scores"],
        "contest_readiness": readiness,
        "consistency_intelligence": consistency
    }
