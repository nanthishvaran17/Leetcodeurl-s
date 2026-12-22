"""
Gray-Box Test Suite: End-to-End Multi-Step API + Database State Verification Flows.
Combines HTTP calls with direct database inspection to verify persistence invariants,
cascading access controls, canonical weekly contest parity, and multi-turn AI state.
"""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.database import Base, get_db
from backend.main import app
from backend.models import (
    Department,
    FacultyStudentAssignment,
    LeetCodeProfileStats,
    Student,
    User,
    WeeklyPublicResult,
    WeeklySession,
)
from unittest.mock import patch

from backend.config import settings
from backend.routes.auth import create_access_token
from backend.services.ai_knowledge_service import AIKnowledgeEngine


@pytest.fixture()
def gb_env():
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

    admin = User(username="gb_admin", email="gb_admin@college.edu", hashed_password="h", role="Admin", is_active=True)
    staff = User(username="gb_staff", email="gb_staff@college.edu", hashed_password="h", role="Staff", department_id=dept.id, is_active=True)
    s_other = Student(reg_no="732224CS602", name="OTHER STUDENT", department_id=dept.id, year_level="III", is_active=True)
    db.add_all([admin, staff, s_other])
    db.commit()

    db.add(LeetCodeProfileStats(student_id=s_other.id, total_solved=90, easy_solved=40, medium_solved=40, hard_solved=10))
    db.commit()

    tokens = {
        "admin": create_access_token({"sub": admin.username, "role": admin.role, "user_id": admin.id}),
        "staff": create_access_token({"sub": staff.username, "role": staff.role, "user_id": staff.id}),
        "dept_id": dept.id,
        "staff_id": staff.id,
        "other_student_id": s_other.id,
    }
    db.close()

    client = TestClient(app)
    try:
        yield client, TestingSession, tokens
    finally:
        app.dependency_overrides.pop(get_db, None)
        engine.dispose()


def test_graybox_student_crud_uppercase_normalization_and_soft_delete(gb_env):
    client, SessionCls, tokens = gb_env
    admin_headers = {"Authorization": f"Bearer {tokens['admin']}"}

    # Step 1: Create student via HTTP with lowercase name -> Student validator uppercases it in DB
    create_res = client.post(
        "/api/students",
        json={
            "reg_no": "732224CS601",
            "name": "kavin raja",
            "department_id": tokens["dept_id"],
            "year_level": "II",
            "email": "kavin@college.edu",
        },
        headers=admin_headers,
    )
    assert create_res.status_code == 200
    created_id = create_res.json()["id"]

    # Step 2: Verify exact DB persistence
    db = SessionCls()
    st_row = db.query(Student).filter(Student.id == created_id).first()
    assert st_row is not None
    assert st_row.name == "KAVIN RAJA"
    assert st_row.reg_no == "732224CS601"
    assert st_row.is_active is True
    db.close()

    # Step 3: Update student via HTTP and verify persisted update in DB
    upd_res = client.put(
        f"/api/students/{created_id}",
        json={"year_level": "III", "name": "kavin raja m"},
        headers=admin_headers,
    )
    assert upd_res.status_code == 200

    db = SessionCls()
    st_row = db.query(Student).filter(Student.id == created_id).first()
    assert st_row.year_level == "III"
    assert st_row.name == "KAVIN RAJA M"
    db.close()

    # Step 4: Soft-delete via HTTP and confirm is_active=False in DB
    del_res = client.delete(f"/api/students/{created_id}?soft_delete=true", headers=admin_headers)
    assert del_res.status_code == 200

    db = SessionCls()
    st_row = db.query(Student).filter(Student.id == created_id).first()
    assert st_row is not None and st_row.is_active is False
    db.close()


def test_graybox_staff_allocation_isolation_and_disable_cascade(gb_env):
    client, SessionCls, tokens = gb_env
    admin_headers = {"Authorization": f"Bearer {tokens['admin']}"}
    staff_headers = {"Authorization": f"Bearer {tokens['staff']}"}

    # Seed one assigned student in DB
    db = SessionCls()
    assigned = Student(reg_no="732224CS603", name="MENTEE ALPHA", department_id=tokens["dept_id"], year_level="II", is_active=True)
    db.add(assigned)
    db.commit()
    assigned_id = assigned.id
    db.close()

    # Assign via HTTP endpoint
    assign_res = client.post(
        "/api/faculty-assignments/assign",
        json={"faculty_id": tokens["staff_id"], "student_ids": [assigned_id]},
        headers=admin_headers,
    )
    assert assign_res.status_code == 200

    # Verify DB join row
    db = SessionCls()
    link = db.query(FacultyStudentAssignment).filter_by(faculty_id=tokens["staff_id"], student_id=assigned_id).first()
    assert link is not None
    db.close()

    # Staff can read assigned student, gets 403 on unassigned student
    ok_res = client.get(f"/api/students/{assigned_id}", headers=staff_headers)
    assert ok_res.status_code == 200
    assert ok_res.json()["reg_no"] == "732224CS603"

    forbidden_res = client.get(f"/api/students/{tokens['other_student_id']}", headers=staff_headers)
    assert forbidden_res.status_code == 403

    # Scoped /api/students list returns ONLY assigned student
    list_res = client.get("/api/students", headers=staff_headers)
    assert list_res.status_code == 200
    items = list_res.json() if isinstance(list_res.json(), list) else list_res.json().get("items", [])
    assert [r["id"] for r in items] == [assigned_id]

    # Disable staff user directly in DB -> existing JWT token must immediately fail closed
    db = SessionCls()
    staff_row = db.query(User).filter(User.id == tokens["staff_id"]).first()
    staff_row.is_active = False
    db.commit()
    db.close()

    disabled_res = client.get(f"/api/students/{assigned_id}", headers=staff_headers)
    assert disabled_res.status_code in (401, 403)


def test_graybox_canonical_contest_api_and_ai_confirmation_flow(gb_env):
    client, SessionCls, tokens = gb_env
    admin_headers = {"Authorization": f"Bearer {tokens['admin']}"}

    db = SessionCls()
    sess = WeeklySession(
        academic_year="2026-27",
        week_number=48,
        session_code="WC_530_GB",
        session_date="29.11.2026",
        contest_id="weekly-contest-530",
        contest_name="Weekly Contest 530",
        status="FINALIZED",
        pipeline_state="FINALIZED",
        total_students=1,
        official_participants=1,
        not_participated=0,
    )
    db.add(sess)
    db.commit()

    wpr = WeeklyPublicResult(
        session_id=sess.id,
        student_id=tokens["other_student_id"],
        reg_no="732224CS602",
        name="OTHER STUDENT",
        dept="CSE(CS)",
        year="III",
        participation_status="PUBLIC_ATTENDED",
        total_contest_solved=3,
        contest_score=12,
        contest_rank=420,
    )
    db.add(wpr)
    db.commit()
    sess_id = sess.id

    # HTTP contest leaderboard matches exact DB WeeklyPublicResult metrics
    lb_res = client.get(f"/api/contests/sessions/{sess_id}/leaderboard", headers=admin_headers)
    assert lb_res.status_code == 200
    lb_data = lb_res.json()
    rows = lb_data.get("entries") or lb_data.get("rows") or []
    assert len(rows) >= 1
    top = rows[0]
    assert top["regNo"] == "732224CS602"
    assert top["totalSolved"] == 3

    # Multi-turn AI assistant PDF confirmation flow against seeded DB state
    admin_user = db.query(User).filter(User.username == "gb_admin").first()
    with (
        patch.object(settings, "GEMINI_API_KEY", None),
        patch("backend.services.llm_service._is_port_open", return_value=False),
    ):
        turn1 = AIKnowledgeEngine.answer_query(
            db=db,
            query_text="weekly intelligence pdf report",
            user=admin_user,
            context_filters={"conversation_id": "gb_ai_flow"},
        )
        assert turn1.get("success") is True
        assert turn1.get("pdfAvailable") is True
        assert "/api/reports/" in str(turn1.get("downloadUrl", ""))

        turn2 = AIKnowledgeEngine.answer_query(
            db=db,
            query_text="yes",
            user=admin_user,
            context_filters={"conversation_id": "gb_ai_flow"},
        )
        assert turn2.get("success") is True
        assert turn2.get("pdfAvailable") is True
        assert turn2.get("downloadUrl") == turn1.get("downloadUrl")
    db.close()
