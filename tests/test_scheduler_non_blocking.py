import asyncio
import time
import threading
import pytest
from fastapi.testclient import TestClient

from backend.main import app
from backend.database import SessionLocal
from backend.models import User
from backend.routes.auth import create_access_token


@pytest.mark.asyncio
async def test_sunday_sync_jobs_never_block_event_loop_or_login(monkeypatch):
    """
    Regression test for Sunday morning 9:00-11:59 AM outage:
    1. Blocking sync work inside sunday_end_job runs via asyncio.to_thread so event loop stays responsive.
    2. tracker_dual_sync_morning releases DB before slow LeetCode fetches so login/FCM never hit SQLite locks.
    """
    from backend import scheduler
    from backend.services.sunday_autopilot import weekly_contest_autopilot

    sync_started = threading.Event()
    allow_sync_finish = threading.Event()

    def _slow_reconcile(session_id=None, db=None):
        sync_started.set()
        allow_sync_finish.wait(timeout=3.0)
        return {"phase": "FINALIZATION", "success": True}

    monkeypatch.setattr(weekly_contest_autopilot, "phase_4_finalization_and_reconciliation", _slow_reconcile)
    monkeypatch.setattr(scheduler, "_acquire_global_lock", lambda *a, **kw: True)
    monkeypatch.setattr(scheduler, "_release_global_lock", lambda *a, **kw: None)

    job_task = asyncio.create_task(scheduler.sunday_end_job())
    # Wait until worker thread is inside slow blocking function
    for _ in range(50):
        if sync_started.is_set():
            break
        await asyncio.sleep(0.02)
    assert sync_started.is_set(), "sunday_end_job should have entered worker thread"

    # Event loop MUST remain responsive while phase_4 is running
    t0 = time.perf_counter()
    await asyncio.sleep(0.01)
    loop_lag_ms = (time.perf_counter() - t0) * 1000.0
    assert loop_lag_ms < 250.0, f"Event loop blocked during sunday_end_job: {loop_lag_ms:.1f}ms"

    allow_sync_finish.set()
    await job_task

    # Verify tracker_dual_sync_morning closes DB during slow HTTP fetch & allows concurrent writes
    import backend.leetcode_tracker as lt

    http_active = asyncio.Event()
    http_release = asyncio.Event()

    async def _fake_fetch(username: str):
        http_active.set()
        await http_release.wait()
        return {"matchedUser": {"submitStatsGlobal": {"acSubmissionNum": []}}, "userContestRankingHistory": []}

    monkeypatch.setattr(lt, "fetch_leetcode_contest_and_submissions", _fake_fetch)
    monkeypatch.setattr(
        lt,
        "classify_student_contest_performance",
        lambda gql, cname: {"attendance_status": "ABSENT", "solved_count": 0, "q1": 0, "q2": 0, "q3": 0, "q4": 0, "badge_type": "RED"},
    )

    dual_task = asyncio.create_task(scheduler.tracker_dual_sync_morning())
    await asyncio.wait_for(http_active.wait(), timeout=5.0)

    # While dual-sync HTTP phase is in flight, API DB writes (FCM register-device) must succeed immediately!
    db = SessionLocal()
    try:
        admin = db.query(User).filter(User.email == "nanthishvaran17@gmail.com").first() or db.query(User).first()
        token = create_access_token({"sub": admin.username, "email": admin.email, "role": admin.role})
    finally:
        db.close()

    def _hit_fcm_register():
        client = TestClient(app, raise_server_exceptions=False)
        return client.post(
            "/api/notifications/register-device",
            json={"device_token": f"test_tok_nonblock_{int(time.time())}", "platform": "android", "app_version": "4.7.1"},
            headers={"Authorization": f"Bearer {token}"},
        )

    resp = await asyncio.to_thread(_hit_fcm_register)
    assert resp.status_code == 200, f"FCM registration failed during dual sync: {resp.status_code} {resp.text}"

    http_release.set()
    await dual_task
