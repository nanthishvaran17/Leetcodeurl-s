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


def test_student_edit_logs_field_diffs_and_exposes_audit_to_management_hod_admin():
    from fastapi.testclient import TestClient
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from sqlalchemy.pool import StaticPool
    from backend.main import app
    from backend.database import Base, get_db
    from backend.models import User, Department, Student, FacultyStudentAssignment
    from backend.routes.auth import create_access_token, get_password_hash

    eng = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    TestSession = sessionmaker(autocommit=False, autoflush=False, bind=eng)
    Base.metadata.create_all(bind=eng)

    def _override_db():
        s = TestSession()
        try:
            yield s
        finally:
            s.close()

    prev_override = app.dependency_overrides.get(get_db)
    app.dependency_overrides[get_db] = _override_db

    db = TestSession()
    try:
        dept = Department(id=1, name="Computer Science and Engineering", code="CSE")
        db.add(dept)
        faculty = User(
            id=101, username="faculty.tester", full_name="Prof. Tester",
            email="faculty.tester@nandhaengg.org",
            hashed_password=get_password_hash("Pass123!"),
            role="Faculty", department_id=1, is_active=True,
        )
        management = User(
            id=102, username="mgmt.viewer", full_name="Management Director",
            email="mgmt.viewer@nandhaengg.org",
            hashed_password=get_password_hash("Pass123!"),
            role="Management", department_id=None, is_active=True,
        )
        hod = User(
            id=103, username="hod.viewer", full_name="HOD CSE",
            email="hod.viewer@nandhaengg.org",
            hashed_password=get_password_hash("Pass123!"),
            role="HOD", department_id=1, is_active=True,
        )
        student = Student(
            id=501, reg_no="732224TEST999", name="AUDIT DIFF TEST",
            department_id=1, year_level="II", username="old_lc_handle",
            phone_number="+919000011111", twelfth_cutoff=160.5, is_active=True,
        )
        db.add_all([faculty, management, hod, student])
        db.flush()
        db.add(FacultyStudentAssignment(faculty_id=101, student_id=501, is_active=True))
        db.commit()
    finally:
        db.close()

    fac_token = create_access_token({"sub": "faculty.tester", "email": "faculty.tester@nandhaengg.org", "role": "Faculty"})
    mgmt_token = create_access_token({"sub": "mgmt.viewer", "email": "mgmt.viewer@nandhaengg.org", "role": "Management"})
    hod_token = create_access_token({"sub": "hod.viewer", "email": "hod.viewer@nandhaengg.org", "role": "HOD"})

    try:
        with TestClient(app) as client:
            with patch("backend.services.live_sync_service.sync_single_student", return_value=None):
                resp = client.patch(
                    "/api/students/501",
                    json={
                        "username": "new_lc_handle_99",
                        "phone_number": "9888877777",
                        "twelfth_cutoff": 188.5,
                    },
                    headers={
                        "Authorization": f"Bearer {fac_token}",
                        "X-App-Origin": "capacitor://localhost",
                    },
                )
                assert resp.status_code == 200, resp.text
                body = resp.json()
                assert body["username"] == "new_lc_handle_99"
                assert body["phone_number"] == "+919888877777"
                assert body["twelfth_cutoff"] == 188.5

                # Both Management and HOD must immediately read the updated data + structured audit trail
                for tok in (mgmt_token, hod_token):
                    aud_resp = client.get(
                        "/api/students/501/audit-history",
                        headers={"Authorization": f"Bearer {tok}"},
                    )
                    assert aud_resp.status_code == 200, aud_resp.text
                    aud_data = aud_resp.json()
                    assert aud_data["student"]["username"] == "new_lc_handle_99"
                    assert aud_data["student"]["phone_number"] == "+919888877777"
                    assert aud_data["student"]["twelfth_cutoff"] == 188.5

                    assert len(aud_data["logs"]) >= 1
                    latest = aud_data["logs"][0]
                    assert latest["action"] == "UPDATE_STUDENT"
                    assert latest["actor_name"] == "Prof. Tester"
                    assert latest["actor_role"] == "Faculty"
                    assert latest["timestamp"] is not None
                    fields = {c["field"]: c for c in latest["changes"]}
                    assert fields["Phone"] == {"field": "Phone", "old": "+919000011111", "new": "+919888877777"}
                    assert fields["12th Cut-off"] == {"field": "12th Cut-off", "old": "160.5", "new": "188.5"}
                    assert fields["LeetCode ID"] == {"field": "LeetCode ID", "old": "old_lc_handle", "new": "new_lc_handle_99"}
    finally:
        if prev_override is not None:
            app.dependency_overrides[get_db] = prev_override
        else:
            app.dependency_overrides.pop(get_db, None)


