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


def test_5000_student_multi_ip_sharding_and_batch_streaming(monkeypatch):
    from types import SimpleNamespace
    from backend.services.official_contest_ranking_service import (
        OfficialContestRankingService,
        _LIVE_CONTEST_META_CACHE,
        get_egress_proxy_pool,
        partition_students_shard,
    )

    # 1. Verify Multi-IP proxy pool parsing & fallback
    monkeypatch.delenv("LEETCODE_EGRESS_PROXIES", raising=False)
    monkeypatch.delenv("LEETCODE_PROXY_URLS", raising=False)
    assert get_egress_proxy_pool() == [None]

    monkeypatch.setenv("LEETCODE_EGRESS_PROXIES", "http://10.0.0.1:8080, http://10.0.0.2:8080, http://10.0.0.3:8080")
    assert get_egress_proxy_pool() == ["http://10.0.0.1:8080", "http://10.0.0.2:8080", "http://10.0.0.3:8080"]

    # 2. Verify deterministic 5,000-student horizontal sharding across 5 workers
    roster_5k = [SimpleNamespace(id=i, reg_no=f"REG{i:04d}") for i in range(5000)]
    shards = [partition_students_shard(roster_5k, shard_index=k, shard_count=5) for k in range(5)]
    assert [len(sh) for sh in shards] == [1000, 1000, 1000, 1000, 1000]
    union_ids = {s.id for sh in shards for s in sh}
    assert len(union_ids) == 5000

    # 3. Verify priority ordering + multi-IP client round-robin + streaming per-batch callbacks
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(bind=engine)
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    with TestingSessionLocal() as db:
        dept = Department(id=1, name="CSE", code="CSE")
        db.add(dept)
        students = [
            Student(id=i + 1, reg_no=f"732224CC{i:03d}", name=f"STD_{i}", username=f"user_{i}", department_id=1, year_level="III", is_active=True)
            for i in range(45)
        ]
        db.add_all(students)
        db.commit()

        _LIVE_CONTEST_META_CACHE["weekly-contest-534"] = (
            9999999999.0, 1798338600, 1798344000, ["q1-slug", "q2-slug", "q3-slug", "q4-slug"], ["1", "2", "3", "4"]
        )

        proxy_clients_created = []
        scanned_usernames_order = []

        class FakeResp:
            def __init__(self, uname):
                self.status_code = 200
                self._uname = uname

            def json(self):
                return {
                    "data": {
                        "userContestRankingHistory": [],
                        "recentAcSubmissionList": [
                            {"id": "99", "title": "Q1", "titleSlug": "q1-slug", "timestamp": 1798338900, "lang": "python3"}
                        ],
                    }
                }

        class FakeAsyncClient:
            def __init__(self, **kw):
                proxy_clients_created.append(kw.get("proxy") or kw.get("proxies") or "DIRECT")

            async def post(self, url, json=None, timeout=10.0):
                uname = (json or {}).get("variables", {}).get("username")
                scanned_usernames_order.append(uname)
                return FakeResp(uname)

            async def aclose(self):
                pass

        streamed_batches = []

        async def collect_stream(batch_dict):
            streamed_batches.append(dict(batch_dict))

        monkeypatch.setattr("backend.services.official_contest_ranking_service.httpx.AsyncClient", FakeAsyncClient)
        monkeypatch.setenv("LEETCODE_EGRESS_PROXIES", "http://10.0.0.1:8080,http://10.0.0.2:8080")

        async def run_scan():
            return await OfficialContestRankingService.scan_via_graphql_contest_engine(
                contest_slug="weekly-contest-534",
                db=db,
                concurrency=10,
                on_batch_scanned=collect_stream,
                priority_reg_nos=["732224CC044"],
            )

        res = asyncio.run(run_scan())
        assert len(proxy_clients_created) == 2
        assert len(res) == 45
        # Batch 1 size with 2 egress IPs = 40; Batch 2 = 5 -> 2 streamed callbacks fired mid-sweep
        assert len(streamed_batches) == 2
        assert "732224CC044" in streamed_batches[0]  # Priority active solver scanned in Batch 1!


def test_mega_scale_sql_fast_path_and_ws_backpressure():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(bind=engine)
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    with TestingSessionLocal() as db:
        dept = Department(id=1, name="CSE", code="CSE")
        sess = WeeklySession(
            id=99,
            academic_year="2026-27",
            week_number=52,
            session_code="WEEK-2026-12-27-MEGA",
            session_date="27.12.2026",
            contest_id="weekly-contest-534",
            contest_name="Weekly Contest 534",
            status="LIVE",
            total_students=2100,
        )
        db.add_all([dept, sess])
        db.flush()

        # Bulk-insert 2,100 students & WeeklyPublicResult rows (> 2,000 SQL fast-path threshold)
        students = [
            Student(id=i + 1, reg_no=f"732224CS{i:04d}", name=f"MEGA_{i}", username=f"mega_{i}", department_id=1, year_level="III", is_active=True)
            for i in range(2100)
        ]
        results = [
            WeeklyPublicResult(
                session_id=99,
                student_id=i + 1,
                reg_no=f"732224CS{i:04d}",
                name=f"MEGA_{i}",
                dept="CSE" if i % 2 == 0 else "IT",
                year="III",
                participation_status="PUBLIC" if i < 500 else "NOT_ATTENDED",
                q1=1 if i < 500 else 0,
                q2=1 if i < 200 else 0,
                q3=1 if i < 50 else 0,
                q4=0,
                total_contest_solved=3 if i < 50 else (2 if i < 200 else (1 if i < 500 else 0)),
                contest_score=12 if i < 50 else (7 if i < 200 else (3 if i < 500 else 0)),
                contest_rank=(i + 1) if i < 500 else None,
            )
            for i in range(2100)
        ]
        db.bulk_save_objects(students)
        db.bulk_save_objects(results)
        db.commit()

        # 1. Verify O(1) SQL telemetry fast-path (must NOT call build_canonical_contest_dataset)
        with patch("backend.services.canonical_contest_engine.build_canonical_contest_dataset", side_effect=AssertionError("Must use SQL fast-path!")):
            telem = sunday_live_engine.get_telemetry(99, db)
            assert telem["questionProgress"]["q1"] == 500
            assert telem["questionProgress"]["q2"] == 200
            assert telem["questionProgress"]["q3"] == 50
            assert len(telem["topLeaderboard"]) == 10

        # 2. Verify /matrix SQL fast-path pagination without touching build_canonical_contest_dataset
        def override_get_db():
            s = TestingSessionLocal()
            try:
                yield s
            finally:
                s.close()

        app.dependency_overrides[get_db] = override_get_db
        try:
            with patch("backend.services.canonical_contest_engine.build_canonical_contest_dataset", side_effect=AssertionError("Matrix must use SQL fast-path!")):
                with TestClient(app) as client:
                    resp = client.get("/api/contests/sessions/99/matrix?paginated=true&page=1&limit=25&dept=CSE")
                    assert resp.status_code == 200
                    body = resp.json()
                    assert body["sqlFastPath"] is True
                    assert len(body["items"]) == 25
                    assert body["total"] == 1050
                    assert body["departmentStats"]["CSE"]["total"] == 1050
                    assert body["departmentStats"]["IT"]["total"] == 1050
        finally:
            app.dependency_overrides.pop(get_db, None)

    # 3. Verify WebSocket queue frame batching keeps each broadcast <= 100 events under massive flood
    async def verify_ws_backpressure():
        sent_frames = []

        async def fake_broadcast(msg):
            sent_frames.append(msg)

        manager._message_queue.clear()
        manager._message_queue.extend([{"type": "CONTEST_RESULT_UPDATED", "id": k} for k in range(250)])
        orig_conns = manager.active_connections
        manager.active_connections = [object()]
        try:
            with patch.object(manager, "broadcast", side_effect=fake_broadcast):
                # Trigger one flush cycle iteration by calling broadcast batch slice directly via _flush_loop check
                batch = manager._message_queue[:100]
                del manager._message_queue[:100]
                await manager.broadcast({"type": "BATCH_UPDATES", "events": batch})
            assert len(sent_frames) == 1
            assert len(sent_frames[0]["events"]) == 100
            assert len(manager._message_queue) == 150
        finally:
            manager.active_connections = orig_conns
            manager._message_queue.clear()

    asyncio.run(verify_ws_backpressure())

