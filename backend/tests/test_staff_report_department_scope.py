"""
Tests that Staff / Faculty users allocated to a specific department (e.g. Cyber Security / CSE(CS))
always get their allocated department in auth scope, universal report generation, exports,
and never silently fall back to 'ALL' / All Departments.
"""

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
import pytest

from backend.main import app
from backend.database import Base, get_db
from backend.models import User, Department, Student, FacultyStudentAssignment, LeetCodeProfileStats, WeeklySession, WeeklyPublicResult
from backend.routes.auth import create_access_token, get_password_hash, _get_user_dept_scope
from backend.services.authorization_service import enforce_department_scope_for_user, resolve_user_report_department_scope


SQLALCHEMY_DATABASE_URL = "sqlite:///:memory:"
engine = create_engine(SQLALCHEMY_DATABASE_URL, connect_args={"check_same_thread": False}, poolclass=StaticPool)
TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


def override_get_db():
    db = TestingSessionLocal()
    try:
        yield db
    finally:
        db.close()


@pytest.fixture(autouse=True)
def setup_db():
    prev_override = app.dependency_overrides.get(get_db)
    app.dependency_overrides[get_db] = override_get_db
    Base.metadata.create_all(bind=engine)
    db = TestingSessionLocal()

    dept_cs = Department(id=1, name="Computer Science and Engineering (Cyber Security)", code="CSE(CS)")
    dept_iot = Department(id=2, name="Computer Science and Engineering (IoT)", code="CSE(IOT)")
    dept_it = Department(id=4, name="Information Technology", code="IT")
    db.add_all([dept_cs, dept_iot, dept_it])

    cyber_staff = User(
        id=201,
        username="cyber_staff",
        full_name="Cyber Staff Member",
        email="cyber.staff@nandha.edu.in",
        hashed_password=get_password_hash("Staff@123"),
        role="Staff",
        department_id=1,
        is_active=True,
    )
    cyber_mentee_only_staff = User(
        id=202,
        username="cyber_mentor_only",
        full_name="Cyber Mentor Only",
        email="cyber.mentor@nandha.edu.in",
        hashed_password=get_password_hash("Staff@123"),
        role="Faculty Mentor",
        department_id=None,
        is_active=True,
    )
    admin_user = User(
        id=203,
        username="global_admin",
        full_name="Admin",
        email="admin@nandha.edu.in",
        hashed_password=get_password_hash("Admin@123"),
        role="Admin",
        department_id=None,
        is_active=True,
    )
    db.add_all([cyber_staff, cyber_mentee_only_staff, admin_user])

    st_cs_1 = Student(
        id=1001, reg_no="732224CC001", name="Cyber Student 1", username="cyber_stu_1",
        department_id=1, year_level="III", is_active=True
    )
    st_iot_1 = Student(
        id=1002, reg_no="732224CI001", name="IoT Student 1", username="iot_stu_1",
        department_id=2, year_level="III", is_active=True
    )
    st_it_1 = Student(
        id=1003, reg_no="732224IT001", name="IT Student 1", username="it_stu_1",
        department_id=4, year_level="III", is_active=True
    )
    db.add_all([st_cs_1, st_iot_1, st_it_1])

    db.add_all([
        LeetCodeProfileStats(student_id=1001, total_solved=120, easy_solved=60, medium_solved=50, hard_solved=10, sync_status="success", status="verified"),
        LeetCodeProfileStats(student_id=1002, total_solved=220, easy_solved=100, medium_solved=100, hard_solved=20, sync_status="success", status="verified"),
        LeetCodeProfileStats(student_id=1003, total_solved=320, easy_solved=120, medium_solved=150, hard_solved=50, sync_status="success", status="verified"),
        FacultyStudentAssignment(faculty_id=202, student_id=1001, is_active=True),
    ])

    ws = WeeklySession(
        id=50,
        academic_year="2026-27",
        week_number=45,
        session_code="WC530",
        session_date="29.11.2026",
        contest_id="weekly-contest-530",
        contest_name="Weekly Contest 530",
        status="FINALIZED",
        finalized=True,
        total_students=3,
    )
    db.add(ws)
    db.add_all([
        WeeklyPublicResult(session_id=50, student_id=1001, reg_no="732224CC001", name="Cyber Student 1", dept="CSE(CS)", year="III", participation_status="PUBLIC_ATTENDED", q1=1, q2=1, total_contest_solved=2, contest_score=6),
        WeeklyPublicResult(session_id=50, student_id=1002, reg_no="732224CI001", name="IoT Student 1", dept="CSE(IOT)", year="III", participation_status="PUBLIC_ATTENDED", q1=1, total_contest_solved=1, contest_score=3),
        WeeklyPublicResult(session_id=50, student_id=1003, reg_no="732224IT001", name="IT Student 1", dept="IT", year="III", participation_status="PUBLIC_ATTENDED", q1=1, q2=1, q3=1, total_contest_solved=3, contest_score=9),
    ])

    db.commit()
    db.close()

    yield

    Base.metadata.drop_all(bind=engine)
    if prev_override is not None:
        app.dependency_overrides[get_db] = prev_override
    else:
        app.dependency_overrides.pop(get_db, None)


def _auth_headers(user_id: int, username: str, role: str):
    token = create_access_token(data={"sub": username, "role": role, "user_id": user_id})
    return {"Authorization": f"Bearer {token}"}


def test_cyber_staff_auth_scope_contains_department_code():
    db = TestingSessionLocal()
    try:
        cyber_staff = db.query(User).filter(User.id == 201).first()
        scope = _get_user_dept_scope(db, cyber_staff)
        assert scope["authorized_department_ids"] == [1]
        assert scope["authorized_department_codes"] == ["CSE(CS)"]
        assert scope["department_code"] == "CSE(CS)"
        assert "Cyber" in scope["department"]

        mentor_only = db.query(User).filter(User.id == 202).first()
        mentor_scope = _get_user_dept_scope(db, mentor_only)
        assert mentor_scope["authorized_department_ids"] == [1]
        assert mentor_scope["authorized_department_codes"] == ["CSE(CS)"]
        assert mentor_scope["department_code"] == "CSE(CS)"
    finally:
        db.close()


def test_enforce_department_scope_blocks_all_and_cross_dept_for_cyber_staff():
    db = TestingSessionLocal()
    try:
        cyber_staff = db.query(User).filter(User.id == 201).first()
        admin_user = db.query(User).filter(User.id == 203).first()

        assert enforce_department_scope_for_user(db, cyber_staff, "ALL") == "CSE(CS)"
        assert enforce_department_scope_for_user(db, cyber_staff, "IT") == "CSE(CS)"
        assert enforce_department_scope_for_user(db, cyber_staff, "CSE(CS)") == "CSE(CS)"
        assert enforce_department_scope_for_user(db, admin_user, "ALL") == "ALL"
        assert enforce_department_scope_for_user(db, admin_user, "IT") == "IT"

        ids, codes = resolve_user_report_department_scope(db, cyber_staff)
        assert ids == [1]
        assert codes == ["CSE(CS)"]
    finally:
        db.close()


def test_generate_universal_report_for_cyber_staff_never_returns_all_depts():
    client = TestClient(app)
    headers = _auth_headers(201, "cyber_staff", "Staff")
    res = client.post(
        "/api/reports/generate",
        json={
            "report_type": "SUNDAY_LIVE_CONTEST",
            "college": "NEC",
            "department": "ALL",
            "year": "ALL",
            "output_scope": "COLLEGE",
            "filters": {"session_id": "50"},
        },
        headers=headers,
    )
    assert res.status_code == 200
    data = res.json()
    assert data["department"] == "CSE(CS)"
    assert data["deptFilter"] == "CSE(CS)"
    rows = data.get("allStudents") or data.get("rows") or []
    assert len(rows) == 1
    assert rows[0]["reg_no"] == "732224CC001"
    assert rows[0]["dept"] == "CSE(CS)"


def test_weekly_performance_report_for_cyber_staff_resolves_cyber_department():
    client = TestClient(app)
    headers = _auth_headers(201, "cyber_staff", "Staff")
    res = client.post(
        "/api/reports/generate",
        json={
            "report_type": "WEEKLY_PERFORMANCE",
            "college": "NEC",
            "department": "ALL",
            "year": "ALL",
            "output_scope": "COLLEGE",
            "filters": {"session_id": "50"},
        },
        headers=headers,
    )
    assert res.status_code == 200
    data = res.json()
    assert data["department"] == "CSE(CS)"
    assert "Cyber Security" in data["department_name"]
    rows = data.get("allStudents") or data.get("rows") or []
    assert len(rows) == 1
    assert rows[0]["reg_no"] == "732224CC001"


def test_export_excel_filename_and_scope_for_cyber_staff():
    client = TestClient(app)
    headers = _auth_headers(201, "cyber_staff", "Staff")
    res = client.get(
        "/api/reports/export-excel?report_type=SUNDAY_LIVE_CONTEST&department=ALL&year=ALL&session_id=50",
        headers=headers,
    )
    assert res.status_code == 200
    disp = res.headers.get("content-disposition", "")
    assert "CSE-CS" in disp
    assert "All-Depts" not in disp


def test_export_pdf_top_performers_scoped_to_cyber_staff():
    client = TestClient(app)
    headers = _auth_headers(201, "cyber_staff", "Staff")
    res = client.get(
        "/api/reports/export-pdf?report_type=STUDENT_PERFORMANCE&department=ALL&year=3&session_id=50",
        headers=headers,
    )
    assert res.status_code == 200
    disp = res.headers.get("content-disposition", "")
    assert "Student_Performance_Detail" in disp
    assert "CSE-CS" in disp
    assert "III-Yr" in disp
    assert ".pdf" in disp

    res_contest = client.get(
        "/api/reports/export-pdf?report_type=SUNDAY_LIVE_CONTEST&department=ALL&year=3&session_id=50",
        headers=headers,
    )
    assert res_contest.status_code == 200
    disp_c = res_contest.headers.get("content-disposition", "")
    assert "Sunday_Live_Contest" in disp_c
    assert "CSE-CS" in disp_c
    assert "III-Yr" in disp_c
    assert "29Nov2026" in disp_c
