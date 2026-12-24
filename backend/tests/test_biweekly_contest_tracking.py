import asyncio
import datetime
from unittest.mock import AsyncMock, patch

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from backend.database import Base
from backend.models import (
    Department,
    LeetCodeContestRatingHistory,
    Student,
    WeeklyPublicResult,
    WeeklySession,
)
from backend.routes.weekly_contests import get_or_create_custom_session, list_weekly_sessions
from backend.services.contest_discovery import (
    IST_TZ,
    calculate_contest_status,
    discover_biweekly_contest_metadata,
    get_most_recent_biweekly_saturday_date,
    is_biweekly_contest_saturday,
)
from backend.services.official_contest_ranking_service import resolve_contest_slug
from backend.services.weekly_session_manager import (
    _reconcile_biweekly_session_from_rating_history,
    get_or_create_current_biweekly_session,
)


def _make_in_memory_db():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    return sessionmaker(autocommit=False, autoflush=False, bind=engine)()


def test_biweekly_discovery_and_status_window():
    assert is_biweekly_contest_saturday(datetime.date(2026, 8, 29)) is True
    assert is_biweekly_contest_saturday(datetime.date(2026, 12, 5)) is True
    assert is_biweekly_contest_saturday(datetime.date(2026, 12, 19)) is True
    assert is_biweekly_contest_saturday(datetime.date(2027, 1, 2)) is True
    # Off-week Saturday and Sunday must return False
    assert is_biweekly_contest_saturday(datetime.date(2026, 12, 26)) is False
    assert is_biweekly_contest_saturday(datetime.date(2026, 12, 20)) is False

    # Off-week Saturday snaps back to most recent Biweekly Saturday (2026-12-19)
    off_sat_dt = datetime.datetime(2026, 12, 26, 21, 35, 0, tzinfo=IST_TZ)
    assert get_most_recent_biweekly_saturday_date(off_sat_dt) == datetime.date(2026, 12, 19)

    bw_date = datetime.date(2026, 12, 19)
    assert calculate_contest_status(bw_date, datetime.datetime(2026, 12, 19, 19, 45, tzinfo=IST_TZ), contest_type="biweekly") == "SCHEDULED"
    assert calculate_contest_status(bw_date, datetime.datetime(2026, 12, 19, 20, 30, tzinfo=IST_TZ), contest_type="biweekly") == "LIVE"
    assert calculate_contest_status(bw_date, datetime.datetime(2026, 12, 19, 21, 35, tzinfo=IST_TZ), contest_type="biweekly") == "FINALIZED"

    meta = discover_biweekly_contest_metadata(bw_date, allow_live_network=False)
    assert meta["contest_id"] == "biweekly-contest-198"
    assert meta["contest_name"] == "Biweekly Contest 198"
    assert meta["session_code"] == "BIWEEK-2026-12-19"
    assert meta["session_date"] == "19.12.2026"
    assert meta["start_time_ist"] == "08:00 PM IST"


def test_reconcile_biweekly_counts_only_genuine_attendees():
    db = _make_in_memory_db()
    try:
        dept = Department(code="CSE(CS)", name="Cyber Security")
        db.add(dept)
        db.flush()

        s1 = Student(reg_no="732224CC001", name="Alpha", username="alpha_u", department_id=dept.id, year_level="III", is_active=True)
        s2 = Student(reg_no="732224CC002", name="Beta", username="beta_u", department_id=dept.id, year_level="III", is_active=True)
        s3 = Student(reg_no="732224CC003", name="Gamma", username="gamma_u", department_id=dept.id, year_level="III", is_active=True)
        db.add_all([s1, s2, s3])
        db.flush()

        sess = WeeklySession(
            id=197,
            academic_year="2026-27",
            session_code="BIWEEK-2026-12-05",
            session_date="05.12.2026",
            contest_id="biweekly-contest-197",
            contest_name="Biweekly Contest 197",
            start_time="20:00",
            end_time="21:30",
            status="FINALIZED",
            total_students=3,
        )
        db.add(sess)
        db.flush()

        # s1 & s2 attended Biweekly 197; s3 attended only Weekly 533 (not Biweekly 197); s2 had attended=False
        db.add_all([
            LeetCodeContestRatingHistory(
                student_id=s1.id, contest_name="Biweekly Contest 197", contest_type="biweekly",
                attended=True, ranking=1240, rating_after=1642.5, problems_solved=2, finish_time_seconds=1920,
            ),
            LeetCodeContestRatingHistory(
                student_id=s2.id, contest_name="Biweekly Contest 197", contest_type="biweekly",
                attended=False, ranking=None, rating_after=1500.0, problems_solved=0,
            ),
            LeetCodeContestRatingHistory(
                student_id=s3.id, contest_name="Weekly Contest 533", contest_type="weekly",
                attended=True, ranking=2100, rating_after=1580.0, problems_solved=2,
            ),
        ])
        db.commit()

        count = _reconcile_biweekly_session_from_rating_history(db, sess, [s1, s2, s3])
        assert count == 1
        wpr1 = db.query(WeeklyPublicResult).filter(WeeklyPublicResult.student_id == s1.id, WeeklyPublicResult.session_id == sess.id).first()
        wpr2 = db.query(WeeklyPublicResult).filter(WeeklyPublicResult.student_id == s2.id, WeeklyPublicResult.session_id == sess.id).first()
        assert wpr1 is not None
        assert wpr1.participation_status == "PUBLIC_ATTENDED"
        assert wpr1.total_contest_solved == 2
        assert wpr1.contest_rank == 1240
        assert wpr1.finish_time == "32m 0s"
        assert wpr2 is None
    finally:
        db.close()


def test_custom_biweekly_session_and_chronological_list_order():
    db = _make_in_memory_db()
    try:
        # Older Weekly 510 + newer Weekly 533
        db.add_all([
            WeeklySession(
                session_code="WEEK-2026-07-12", session_date="12.07.2026",
                contest_id="weekly-contest-510", contest_name="Weekly Contest 510",
                start_time="08:00", end_time="09:30", status="FINALIZED", total_students=10,
            ),
            WeeklySession(
                session_code="WEEK-2026-12-20", session_date="20.12.2026",
                contest_id="weekly-contest-533", contest_name="Weekly Contest 533",
                start_time="08:00", end_time="09:30", status="FINALIZED", total_students=10,
            ),
        ])
        db.commit()

        custom = get_or_create_custom_session(date="2026-12-19", contest_type=None, db=db)
        assert custom["sessionCode"] == "BIWEEK-2026-12-19"
        assert custom["contestId"] == "biweekly-contest-198"
        assert custom["contestName"] == "Biweekly Contest 198"
        assert custom["contestType"] == "biweekly"

        # Chronological descending: Weekly 533 (20.12.2026) -> Biweekly 198 (19.12.2026) -> Weekly 510 (12.07.2026)
        with patch("backend.routes.weekly_contests.get_current_ist_datetime", return_value=datetime.datetime(2026, 12, 24, 12, 0, tzinfo=IST_TZ)):
            listed = list_weekly_sessions(db=db)
        names = [x["contestName"] for x in listed]
        idx_533 = names.index("Weekly Contest 533")
        idx_198 = names.index("Biweekly Contest 198")
        idx_510 = names.index("Weekly Contest 510")
        assert idx_533 < idx_198 < idx_510
        assert resolve_contest_slug(WeeklySession(contest_name="Biweekly Contest 198")) == "biweekly-contest-198"
    finally:
        db.close()


def test_scheduler_biweekly_job_skips_offweek_and_runs_on_biweekly_saturday():
    from backend.scheduler import saturday_2135_biweekly_contest_job

    db = _make_in_memory_db()
    try:
        # 1. Off-week Saturday (2026-12-26) -> skipped cleanly without creating fake session
        off_dt = datetime.datetime(2026, 12, 26, 21, 35, tzinfo=IST_TZ)
        with patch("backend.scheduler.SessionLocal", return_value=db), \
             patch.object(db, "close", return_value=None), \
             patch("backend.scheduler._acquire_global_lock", return_value=True), \
             patch("backend.scheduler._release_global_lock", return_value=None), \
             patch("backend.scheduler.get_setting_value", return_value="true"), \
             patch("backend.services.contest_discovery.get_current_ist_datetime", return_value=off_dt):
            res_skip = asyncio.run(saturday_2135_biweekly_contest_job())
            assert res_skip["status"] == "skipped"
            assert db.query(WeeklySession).filter(WeeklySession.session_code == "BIWEEK-2026-12-26").first() is None

        # 2. Official Biweekly Saturday (2026-12-19) -> creates BIWEEK-2026-12-19 & calls ranking scanner
        on_dt = datetime.datetime(2026, 12, 19, 21, 35, tzinfo=IST_TZ)
        mock_scan = AsyncMock(return_value={"success": True, "total_matched": 12})
        with patch("backend.scheduler.SessionLocal", return_value=db), \
             patch.object(db, "close", return_value=None), \
             patch("backend.scheduler._acquire_global_lock", return_value=True), \
             patch("backend.scheduler._release_global_lock", return_value=None), \
             patch("backend.scheduler.get_setting_value", return_value="true"), \
             patch("backend.services.contest_discovery.get_current_ist_datetime", return_value=on_dt), \
             patch("backend.services.official_contest_ranking_service.OfficialContestRankingService.scan_and_sync_contest", mock_scan), \
             patch("backend.services.live_sync_service.start_full_sync_job", return_value={"job_id": "J1"}):
            res_ok = asyncio.run(saturday_2135_biweekly_contest_job())
            assert res_ok["status"] == "success"
            assert res_ok["contest"] == "Biweekly Contest 198"
            assert mock_scan.await_count == 1
            sess = db.query(WeeklySession).filter(WeeklySession.session_code == "BIWEEK-2026-12-19").first()
            assert sess is not None
            assert sess.status == "FINALIZED"
            assert sess.start_time == "20:00"
    finally:
        db.close()
