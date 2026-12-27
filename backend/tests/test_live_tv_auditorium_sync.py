import asyncio
import datetime
from unittest.mock import patch
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.database import get_db
from backend.main import app
from backend.models import Base, Department, Student, WeeklyPublicResult, WeeklySession
from backend.services.weekly_session_manager import get_or_create_current_weekly_session, sunday_live_engine
from backend.websocket_manager import manager


IST = ZoneInfo("Asia/Kolkata")


def test_live_tv_auditorium_end_to_end_auto_start_and_sync(monkeypatch):
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    # Sunday 08:15 AM IST (inside 08:00-09:30 AM live contest window)
    sunday_0815_ist = datetime.datetime(2026, 12, 27, 8, 15, 0, tzinfo=IST)

    db = TestingSessionLocal()
    try:
        dept = Department(id=1, name="CSE Cyber Security", code="CSE(CS)")
        student = Student(
            id=1,
            reg_no="732224CC001",
            name="ARUN KUMAR",
            username="arun_lc",
            department_id=1,
            year_level="III",
            is_active=True,
        )
        today_sess = WeeklySession(
            id=45,
            academic_year="2026-27",
            week_number=52,
            session_code="WEEK-2026-12-27",
            session_date="27.12.2026",
            contest_id="weekly-contest-534",
            contest_name="Weekly Contest 534",
            start_time="08:00",
            end_time="09:30",
            status="SCHEDULED",
            total_students=1,
        )
        future_sess = WeeklySession(
            id=51,
            academic_year="2026-27",
            week_number=53,
            session_code="WEEK-2027-01-03",
            session_date="03.01.2027",
            contest_id="weekly-contest-535",
            contest_name="Weekly Contest 535",
            start_time="08:00",
            end_time="09:30",
            status="SCHEDULED",
            total_students=1,
        )
        db.add_all([dept, student, today_sess, future_sess])
        db.commit()

        # 1. Even with future session #51 having a higher ID, current session MUST resolve today's #45 and mark it LIVE
        with patch("backend.services.weekly_session_manager.get_most_recent_sunday_date", return_value=sunday_0815_ist.date()), \
             patch("backend.services.contest_discovery.calculate_contest_status", return_value="LIVE"):
            resolved = get_or_create_current_weekly_session(db)
            assert resolved.id == 45
            assert resolved.status == "LIVE"
            assert db.query(WeeklyPublicResult).filter_by(session_id=45).count() == 1

        # 2. Verify live-status endpoint promotes SCHEDULED -> LIVE and returns accurate timeRemainingSec > 0
        today_sess.status = "SCHEDULED"
        db.commit()

        def override_get_db():
            s = TestingSessionLocal()
            try:
                yield s
            finally:
                s.close()

        app.dependency_overrides[get_db] = override_get_db
        monkeypatch.setattr("backend.routes.weekly_contests.get_current_ist_datetime", lambda: sunday_0815_ist)
        monkeypatch.setattr("backend.services.weekly_session_manager.get_current_ist_datetime", lambda: sunday_0815_ist)

        # Prevent real infinite background loop when testing API auto-promotion; capture spawn call instead
        spawned_sessions = []

        async def fake_spawn(session_id, _factory):
            spawned_sessions.append(session_id)

        monkeypatch.setattr(sunday_live_engine, "run_live_sync_cycle", fake_spawn)
        sunday_live_engine.is_running = False
        sunday_live_engine.is_paused = False

        with TestClient(app) as client:
            resp = client.get("/api/contests/sessions/45/live-status")
            assert resp.status_code == 200
            data = resp.json()
            assert data["status"] == "LIVE"
            assert data["isLive"] is True
            assert data["timeRemainingSec"] == 75 * 60
            assert data["nextUpdateSec"] == 20
            assert 45 in spawned_sessions
    finally:
        app.dependency_overrides.pop(get_db, None)
        db.close()

    # 3. Verify run_live_sync_cycle persists Q1+Q2 solve, populates questionProgress, and queues WS summary + SYNC_COMPLETED
    async def run_one_sweep():
        db2 = TestingSessionLocal()
        try:
            async def fake_graphql_scan(contest_slug, db, concurrency=25, **kwargs):
                return {
                    "732224CC001": {
                        "total_solved": 2,
                        "q1": 1,
                        "q2": 1,
                        "q3": 0,
                        "q4": 0,
                        "rank": 142,
                        "score": 7,
                        "finish_time": "14m 10s",
                        "q1_secs": 210,
                        "q2_secs": 850,
                    }
                }

            orig_sleep = asyncio.sleep

            async def stop_after_first_sweep(_secs):
                sunday_live_engine.is_running = False
                await orig_sleep(0)

            manager._message_queue.clear()
            broadcast_calls = []

            async def capture_broadcast(msg):
                broadcast_calls.append(msg)

            with patch("backend.services.official_contest_ranking_service.OfficialContestRankingService.scan_via_graphql_contest_engine", side_effect=fake_graphql_scan), \
                 patch("backend.services.weekly_session_manager.asyncio.sleep", side_effect=stop_after_first_sweep), \
                 patch.object(manager, "broadcast", side_effect=capture_broadcast):
                # Restore real method on instance
                from backend.services.weekly_session_manager import SundayLiveContestEngine
                await SundayLiveContestEngine.run_live_sync_cycle(sunday_live_engine, 45, TestingSessionLocal)

            queued_types = [m.get("type") for m in manager._message_queue]
            assert "CONTEST_RESULT_UPDATED" in queued_types
            assert "CONTEST_SUMMARY_UPDATED" in queued_types
            summary_msg = next(m for m in manager._message_queue if m.get("type") == "CONTEST_SUMMARY_UPDATED")
            assert summary_msg["metrics"]["questionProgress"] == {
                "q1": 1, "q2": 1, "q3": 0, "q4": 0, "totalSolved": 2, "avgSolved": 2.0
            }
            assert any(m.get("type") == "SYNC_COMPLETED" for m in broadcast_calls)

            telem = sunday_live_engine.get_telemetry(45, db2)
            assert telem["questionProgress"]["q1"] == 1
            assert telem["questionProgress"]["q2"] == 1
            assert telem["questionProgress"]["totalSolved"] == 2
            assert len(telem["liveEvents"]) >= 2

            # Monotonic guard check: if a subsequent sweep returns 0/incomplete, Q1+Q2 MUST NEVER regress to 0
            async def fake_partial_drop_scan(contest_slug, db, concurrency=12, **kwargs):
                return {
                    "732224CC001": {
                        "total_solved": 0, "q1": 0, "q2": 0, "q3": 0, "q4": 0, "rank": None, "score": 0,
                    }
                }

            with patch("backend.services.official_contest_ranking_service.OfficialContestRankingService.scan_via_graphql_contest_engine", side_effect=fake_partial_drop_scan), \
                 patch("backend.services.weekly_session_manager.asyncio.sleep", side_effect=stop_after_first_sweep), \
                 patch.object(manager, "broadcast", side_effect=capture_broadcast):
                await SundayLiveContestEngine.run_live_sync_cycle(sunday_live_engine, 45, TestingSessionLocal)

            wpr = db2.query(WeeklyPublicResult).filter_by(session_id=45, reg_no="732224CC001").first()
            assert wpr.q1 == 1 and wpr.q2 == 1 and wpr.total_contest_solved == 2
        finally:
            sunday_live_engine.is_running = False
            manager._message_queue.clear()
            db2.close()

    asyncio.run(run_one_sweep())
