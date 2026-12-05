import datetime
from unittest.mock import AsyncMock, patch
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.database import Base, get_db
from backend.main import app
from backend.models import Department, LeetCodeProfileStats, Student, User
from backend.routes.auth import get_current_user


@pytest.fixture()
def isolated_client():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    db = TestingSessionLocal()
    dept_cse = Department(name="Computer Science", code="CSE")
    dept_ece = Department(name="Electronics", code="ECE")
    db.add_all([dept_cse, dept_ece])
    db.commit()
    db.refresh(dept_cse)
    db.refresh(dept_ece)

    admin = User(username="refresh_admin", email="refresh_admin@test.edu", hashed_password="x", role="admin", is_active=True)
    hod_ece = User(username="refresh_hod_ece", email="hod_ece@test.edu", hashed_password="x", role="hod", department_id=dept_ece.id, is_active=True)
    db.add_all([admin, hod_ece])
    db.commit()
    db.refresh(admin)
    db.refresh(hod_ece)

    student = Student(
        reg_no="732224CI044",
        name="RITHANYA S",
        department_id=dept_cse.id,
        year_level="II",
        username="RithanyaSivagami",
        is_active=True,
    )
    db.add(student)
    db.commit()
    db.refresh(student)

    stats = LeetCodeProfileStats(
        student_id=student.id,
        total_solved=1038,
        easy_solved=303,
        medium_solved=493,
        hard_solved=242,
        contest_rating=1923.0,
        contest_global_ranking=35627,
        sync_status="success",
        status="verified",
    )
    db.add(stats)
    db.commit()

    def _override_get_db():
        session = TestingSessionLocal()
        try:
            yield session
        finally:
            session.close()

    app.dependency_overrides[get_db] = _override_get_db
    client = TestClient(app, raise_server_exceptions=False)
    try:
        yield client, TestingSessionLocal, student.id, admin, hod_ece
    finally:
        app.dependency_overrides.pop(get_db, None)
        app.dependency_overrides.pop(get_current_user, None)
        db.close()
        Base.metadata.drop_all(bind=engine)


def test_refresh_student_requires_auth(isolated_client):
    client, _, student_id, _, _ = isolated_client
    app.dependency_overrides.pop(get_current_user, None)
    resp = client.post(
        f"/api/students/{student_id}/refresh",
        headers={"Origin": "https://localhost", "X-Capacitor-Platform": "android"},
    )
    assert resp.status_code == 401
    assert resp.headers.get("access-control-allow-origin") == "https://localhost"


def test_refresh_student_enforces_department_rbac(isolated_client):
    client, _, student_id, _, hod_ece = isolated_client
    app.dependency_overrides[get_current_user] = lambda: hod_ece
    resp = client.post(
        f"/api/students/{student_id}/refresh",
        headers={"Origin": "https://localhost", "X-Capacitor-Platform": "android"},
    )
    assert resp.status_code == 403
    assert resp.headers.get("access-control-allow-origin") == "https://localhost"


def test_refresh_student_succeeds_and_returns_updated_stats(isolated_client):
    client, SessionMaker, student_id, admin, _ = isolated_client
    app.dependency_overrides[get_current_user] = lambda: admin

    now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()

    async def fake_sync(sid: int, timeout: float = 30.0):
        with SessionMaker() as s:
            st = s.query(LeetCodeProfileStats).filter(LeetCodeProfileStats.student_id == sid).first()
            st.total_solved = 1045
            st.easy_solved = 305
            st.medium_solved = 496
            st.hard_solved = 244
            st.sync_status = "success"
            st.last_verified_at = datetime.datetime.now(datetime.timezone.utc)
            s.commit()
        return {
            "status": "success",
            "student_id": sid,
            "name": "RITHANYA S",
            "last_verified_at": now_iso,
            "stats": {"total_solved": 1045},
        }

    with patch("backend.routes.students.sync_single_student_by_id", side_effect=fake_sync):
        resp = client.post(
            f"/api/students/{student_id}/refresh",
            headers={"Origin": "https://localhost", "X-Capacitor-Platform": "android"},
        )

    assert resp.status_code == 200
    assert resp.headers.get("access-control-allow-origin") == "https://localhost"
    body = resp.json()
    assert body["status"] == "success"
    assert body["total_solved"] == 1045
    assert body["stats"]["total_solved"] == 1045


def test_refresh_student_nested_error_returned_with_400_and_cors(isolated_client):
    client, _, student_id, admin, _ = isolated_client
    app.dependency_overrides[get_current_user] = lambda: admin

    with patch(
        "backend.routes.students.sync_single_student_by_id",
        new=AsyncMock(return_value={"status": "failed", "stats": {"error": "LeetCode profile not found (404)"}}),
    ):
        resp = client.post(
            f"/api/students/{student_id}/refresh",
            headers={"Origin": "https://localhost", "X-Capacitor-Platform": "android"},
        )

    assert resp.status_code == 400
    assert resp.headers.get("access-control-allow-origin") == "https://localhost"
    assert resp.json()["detail"] == "LeetCode profile not found (404)"


def test_unhandled_500_exception_preserves_cors_headers(isolated_client):
    client, _, student_id, admin, _ = isolated_client
    app.dependency_overrides[get_current_user] = lambda: admin

    with patch(
        "backend.routes.students.sync_single_student_by_id",
        new=AsyncMock(side_effect=RuntimeError("Simulated unexpected crash")),
    ):
        # Test inside refresh_single_student's outer exception or global_exception_handler directly
        pass

    # Trigger global_exception_handler via an unhandled exception in a route dependency
    def _boom():
        raise RuntimeError("Unexpected middleware/route failure")

    app.dependency_overrides[get_current_user] = _boom
    resp = client.post(
        f"/api/students/{student_id}/refresh",
        headers={"Origin": "https://localhost", "X-Capacitor-Platform": "android"},
    )
    assert resp.status_code == 500
    assert resp.headers.get("access-control-allow-origin") == "https://localhost"
    assert "internal server error" in resp.json()["detail"].lower()
