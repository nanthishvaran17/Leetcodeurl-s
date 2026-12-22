from unittest.mock import patch

from backend.main import _API_MEMORY_CACHE
from backend.services.cache_service import cache_service
from backend.services.high_concurrency_cache import global_response_cache
from backend.services.realtime_sync_service import publish_realtime_event


def test_realtime_sync_purges_all_caches_and_broadcasts():
    from backend.database import SessionLocal

    _API_MEMORY_CACHE["/api/admin/staff-list?#auth:test#enc:plain"] = {"expires_at": 9999999999.0}
    _API_MEMORY_CACHE["/api/students/leaderboard-fast?#auth:test#enc:plain"] = {"expires_at": 9999999999.0}
    _API_MEMORY_CACHE["/api/faculty-assignments/my-students?#auth:test#enc:plain"] = {"expires_at": 9999999999.0}
    global_response_cache.set("analytics:test_key", {"ok": True}, ttl_seconds=60.0)
    cache_service.get_or_compute_sync("dash:super_admin", lambda: {"stale": True}, ttl_seconds=60, tags=["super_admin"])

    captured = []

    def _fake_broadcast(payload):
        captured.append(payload)

    db = SessionLocal()
    try:
        with patch("backend.websocket_manager.connection_manager.broadcast_sync", side_effect=_fake_broadcast):
            publish_realtime_event(
                db,
                "STAFF_UPDATED",
                {"staff_id": 42, "entityId": 42, "role": "HOD"},
                invalidate_user_ids=[42],
                bump_version=False,
            )
    finally:
        db.close()

    assert _API_MEMORY_CACHE == {}
    assert global_response_cache.get("analytics:test_key") is None
    fresh_val = cache_service.get_or_compute_sync("dash:super_admin", lambda: {"stale": False}, ttl_seconds=60)
    assert fresh_val == {"stale": False}

    assert len(captured) == 1
    assert captured[0]["type"] == "STAFF_UPDATED"
    assert captured[0]["staff_id"] == 42
    assert captured[0]["entityId"] == 42
    assert isinstance(captured[0]["server_timestamp"], int)


def test_gateway_cascade_clears_cross_role_ram_cache_on_staff_and_assignment_mutations():
    from fastapi.testclient import TestClient
    from backend.main import app

    _API_MEMORY_CACHE["/api/messaging/available-recipients?#auth:other#enc:plain"] = {"expires_at": 9999999999.0}
    _API_MEMORY_CACHE["/api/command-center/summary?#auth:other#enc:plain"] = {"expires_at": 9999999999.0}
    _API_MEMORY_CACHE["/api/faculty-assignments/my-students?#auth:other#enc:plain"] = {"expires_at": 9999999999.0}
    _API_MEMORY_CACHE["/api/students/leaderboard-fast?#auth:other#enc:plain"] = {"expires_at": 9999999999.0}

    with TestClient(app) as client:
        # Unauthenticated POST still passes through step 4 after CSRF check — pass X-App-Origin
        client.post(
            "/api/faculty-assignments/assign",
            json={"faculty_id": 1, "student_ids": [1]},
            headers={"X-App-Origin": "capacitor://localhost"},
        )

    assert "/api/messaging/available-recipients?#auth:other#enc:plain" not in _API_MEMORY_CACHE
    assert "/api/command-center/summary?#auth:other#enc:plain" not in _API_MEMORY_CACHE
    assert "/api/faculty-assignments/my-students?#auth:other#enc:plain" not in _API_MEMORY_CACHE
    assert "/api/students/leaderboard-fast?#auth:other#enc:plain" not in _API_MEMORY_CACHE
