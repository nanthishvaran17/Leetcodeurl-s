import datetime
from unittest.mock import patch

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from backend.database import Base
from backend.models import (
    Department,
    FacultyStudentAssignment,
    LeetCodeProfileStats,
    Student,
    StudentStatSnapshot,
    User,
    WeeklyPublicResult,
    WeeklySession,
)
from backend.services.automatic_notification_engine import AutomaticNotificationEngine


@pytest.fixture()
def daily_digest_db(tmp_path):
    db_file = tmp_path / "daily_digest_test.db"
    engine = create_engine(
        f"sqlite:///{db_file}",
        connect_args={"check_same_thread": False},
    )
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)
    db = TestingSessionLocal()
    try:
        dept = Department(id=1, name="Computer Science & Engineering", code="CSE")
        faculty = User(
            id=10,
            username="mentor.klothu",
            institutional_id="NEC-CSE-FAC-010",
            email="mentor.klothu@nandhaengg.org",
            full_name="Mr. R. Klothungasuryapandi",
            role="Faculty Mentor",
            hashed_password="hash",
            is_active=True,
        )
        db.add_all([dept, faculty])

        now_utc = datetime.datetime.now(datetime.timezone.utc)
        s1 = Student(id=1, reg_no="732225CS001", name="Ananya R", department_id=1, year_level="II", username="ananya_r", is_active=True)
        s2 = Student(id=2, reg_no="732225CS002", name="Bala M", department_id=1, year_level="II", username="bala_m", is_active=True)
        s3 = Student(id=3, reg_no="732225CS003", name="Charan K", department_id=1, year_level="II", username="charan_k", is_active=True)
        db.add_all([s1, s2, s3])

        # S1: 155 solved (crosses 150 milestone in last 24h via +8 delta)
        # S2: 92 solved (0 delta in last 24h -> must NOT trigger false milestone; +12 in 7d)
        # S3: 0 solved, inactive 5d + missing link
        st1 = LeetCodeProfileStats(
            student_id=1, total_solved=155, easy_solved=70, medium_solved=65, hard_solved=20,
            contest_rating=1725.4, max_streak=34, status="OK", last_updated=now_utc - datetime.timedelta(hours=2),
        )
        st2 = LeetCodeProfileStats(
            student_id=2, total_solved=92, easy_solved=50, medium_solved=35, hard_solved=7,
            contest_rating=None, max_streak=12, status="OK", last_updated=now_utc - datetime.timedelta(hours=3),
        )
        st3 = LeetCodeProfileStats(
            student_id=3, total_solved=0, easy_solved=0, medium_solved=0, hard_solved=0,
            contest_rating=None, max_streak=0, status="MISSING LINK", last_updated=now_utc - datetime.timedelta(days=5),
        )
        db.add_all([st1, st2, st3])

        db.add_all([
            FacultyStudentAssignment(faculty_id=10, student_id=1, is_active=True),
            FacultyStudentAssignment(faculty_id=10, student_id=2, is_active=True),
            FacultyStudentAssignment(faculty_id=10, student_id=3, is_active=True),
        ])

        db.add_all([
            StudentStatSnapshot(student_id=1, total_solved=155, delta_total=8, captured_at=now_utc - datetime.timedelta(hours=4)),
            StudentStatSnapshot(student_id=2, total_solved=92, delta_total=12, captured_at=now_utc - datetime.timedelta(days=3)),
        ])

        sess = WeeklySession(id=50, contest_name="Weekly Contest 533", session_date="2026-12-20")
        db.add(sess)
        db.add_all([
            WeeklyPublicResult(session_id=50, student_id=1, reg_no="732225CS001", name="Ananya R", dept="CSE", year="II", participation_status="PUBLIC_ATTENDED", total_contest_solved=3, contest_rank=1250),
            WeeklyPublicResult(session_id=50, student_id=2, reg_no="732225CS002", name="Bala M", dept="CSE", year="II", participation_status="VIRTUAL_ATTENDED", total_contest_solved=2, contest_rank=0),
            WeeklyPublicResult(session_id=50, student_id=3, reg_no="732225CS003", name="Charan K", dept="CSE", year="II", participation_status="PUBLIC_NOT_ATTENDED", total_contest_solved=0, contest_rank=0),
        ])
        db.commit()
        yield db
    finally:
        db.close()


def test_daily_faculty_notification_contains_deep_live_breakdown(daily_digest_db):
    captured = []

    def _capture_emit(**kwargs):
        captured.append(kwargs)
        return {"success": True}

    with patch("backend.services.automatic_notification_engine.NotificationService.emit_event", side_effect=_capture_emit):
        with patch("backend.services.bot_notification_service.BotNotificationService.send_telegram_message"):
            res = AutomaticNotificationEngine.run_daily_faculty_performance_job(daily_digest_db)

    assert res["dispatched"] == 1
    assert len(captured) == 1

    notif = captured[0]
    body = notif["body"]
    assert notif["title"] == "Daily Allocated Mentees Status (10:00 AM)"

    # Cohort Overview & Difficulty Mix
    assert "COHORT OVERVIEW (3 Allocated Mentees)" in body
    assert "239 -> 247 (+8 today) | Avg 82.3/student" in body
    assert "Easy 120 | Medium 100 | Hard 27" in body
    assert "1/3 Achieved (33.3%) | 2 In Progress" in body
    assert "1/3 Rated (Avg 1725)" in body
    assert "Max Streak: ANANYA R (34d)" in body

    # 24h vs 7d momentum + exact milestone crossing (only S1 crossed 150, not S2 with 0 delta!)
    assert "DAILY & 7-DAY MOMENTUM (10:00 AM IST)" in body
    assert "Rolling 7-Day Momentum: +20 solved across 2/3 active solvers" in body
    assert "Milestones (24h): 1" in body
    assert "Top 24h Improvers: ANANYA R (+8)" in body
    assert "Top 7d Improvers: BALA M (+12), ANANYA R (+8)" in body

    # Latest Weekly Contest & Portfolio Leaders & Follow-up
    assert "LATEST CONTEST (Weekly Contest 533)" in body
    assert "Attendance: 2/3 (66.7%) — Official: 1 | Virtual: 1 | Absent: 1" in body
    assert "Top Scorer: ANANYA R (3/4, Rank 1,250)" in body
    assert "Contest Absentees (1): CHARAN K (732225CS003)" in body

    assert "TOP PORTFOLIO LEADERS" in body
    assert "#1 ANANYA R (732225CS001) — 155 solved | Rating 1725 | Streak 34d" in body
    assert "Closest to 100 Target: BALA M (92/100, -8)" in body
    assert "Inactive 3d+ / Zero Solved: CHARAN K (732225CS003)" in body
    assert "Profile Link Issues: CHARAN K [MISSING LINK]" in body
