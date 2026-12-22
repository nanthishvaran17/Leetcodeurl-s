"""
Black-Box Test Suite: Public/Authenticated HTTP Contracts, Status Codes, Headers & Payload Validation.
Exercises the FastAPI HTTP interface strictly via request/response contracts (status codes,
error handling, headers, JSON schema, binary signatures) without relying on internal DB state.
"""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.database import Base, get_db
from backend.main import app
from backend.models import Department, Student, User
from backend.routes.auth import create_access_token


@pytest.fixture()
def bb_env():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    def _override_db():
        s = TestingSession()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_db] = _override_db
    db = TestingSession()
    dept = Department(code="CSE(CS)", name="Cyber Security")
    db.add(dept)
    db.commit()

    admin = User(username="bb_admin", email="bb_admin@college.edu", hashed_password="h", role="Admin", is_active=True)
    staff = User(username="bb_staff", email="bb_staff@college.edu", hashed_password="h", role="Staff", department_id=dept.id, is_active=True)
    dept2 = Department(code="IT", name="Information Technology")
    db.add(dept2)
    db.commit()
    other_staff = User(username="bb_other_staff", email="bb_other_staff@college.edu", hashed_password="h", role="Staff", department_id=dept2.id, is_active=True)
    student = Student(reg_no="732224CS701", name="BLACKBOX STUDENT", department_id=dept.id, year_level="II", is_active=True)
    db.add_all([admin, staff, other_staff, student])
    db.commit()

    tokens = {
        "admin": create_access_token({"sub": admin.username, "role": admin.role, "user_id": admin.id}),
        "staff": create_access_token({"sub": staff.username, "role": staff.role, "user_id": staff.id}),
        "other_staff": create_access_token({"sub": other_staff.username, "role": other_staff.role, "user_id": other_staff.id}),
    }
    db.close()

    client = TestClient(app)
    try:
        yield client, tokens
    finally:
        app.dependency_overrides.pop(get_db, None)
        engine.dispose()


def test_blackbox_health_and_security_headers(bb_env):
    client, _ = bb_env
    res = client.get("/health")
    assert res.status_code == 200
    body = res.json()
    assert body.get("status") == "healthy"
    assert res.headers.get("x-content-type-options") == "nosniff"
    assert res.headers.get("x-frame-options") in ("DENY", "SAMEORIGIN")


def test_blackbox_unauthenticated_rejection(bb_env):
    client, _ = bb_env
    assert client.post("/api/system/sync-now").status_code in (401, 403)
    assert client.post("/api/system/run-scheduler-now").status_code in (401, 403)
    assert client.post("/api/students", json={"reg_no": "X", "name": "Y", "department_id": 1, "year_level": "I"}).status_code in (401, 403)
    assert client.post("/api/faculty-assignments/assign", json={"faculty_id": 1, "student_ids": [1]}).status_code in (401, 403)
    assert client.get("/api/reports/download/NON_EXISTENT").status_code == 401
    assert client.get("/api/auth/me").status_code in (401, 403)


def test_blackbox_role_authorization_boundaries(bb_env):
    client, tokens = bb_env
    staff_headers = {"Authorization": f"Bearer {tokens['staff']}"}
    other_staff_headers = {"Authorization": f"Bearer {tokens['other_staff']}"}

    # Staff cannot trigger admin-only system operations, permanent hard-deletes, or cross-dept deletes
    assert client.post("/api/system/sync-now", headers=staff_headers).status_code == 403
    assert client.post("/api/system/run-scheduler-now", headers=staff_headers).status_code == 403
    assert client.delete("/api/students/1?soft_delete=false", headers=staff_headers).status_code == 403
    assert client.delete("/api/students/1", headers=other_staff_headers).status_code == 403


def test_blackbox_invalid_input_422_and_not_found_404(bb_env):
    client, tokens = bb_env
    admin_headers = {"Authorization": f"Bearer {tokens['admin']}"}

    # Malformed / missing required fields return clean 422 validation errors (never 500)
    bad_student = client.post("/api/students", json={"name": "Missing Reg"}, headers=admin_headers)
    assert bad_student.status_code == 422

    bad_assign = client.post("/api/faculty-assignments/assign", json={"faculty_id": 1, "student_ids": []}, headers=admin_headers)
    assert bad_assign.status_code == 422

    # Non-existent IDs return 404 (never unhandled 500)
    assert client.get("/api/students/999999", headers=admin_headers).status_code == 404
    assert client.get("/api/stats/snapshots/999999", headers=admin_headers).status_code == 404
    assert client.get("/api/reports/download/NON_EXISTENT_REPORT_ID", headers=admin_headers).status_code == 404


def test_blackbox_public_leaderboard_and_auth_session_contracts(bb_env):
    client, _ = bb_env
    lb = client.get("/api/students/leaderboard-fast")
    assert lb.status_code == 200
    assert isinstance(lb.json(), list)

    sess = client.get("/api/auth/session")
    assert sess.status_code in (200, 401)
    if sess.status_code == 200:
        assert sess.json().get("authenticated") is False

    sample_xl = client.get("/api/students/sample-excel")
    assert sample_xl.status_code == 200
    assert sample_xl.content[:2] == b"PK"
