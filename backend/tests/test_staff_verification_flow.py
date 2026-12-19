from pathlib import Path
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from backend.database import Base, get_db
from backend.main import app
from backend.models import Department, StaffVerification, User
from backend.routes import staff_verification as sv_route
from backend.routes.auth import create_access_token, get_password_hash


@pytest.fixture()
def verif_env(tmp_path, monkeypatch):
    db_file = tmp_path / "staff_verif_test.db"
    storage_dir = tmp_path / "private_docs"
    storage_dir.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(sv_route, "PRIVATE_STORAGE_DIR", str(storage_dir))

    engine = create_engine(
        f"sqlite:///{db_file}",
        connect_args={"check_same_thread": False},
    )
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    def _override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    prev_override = app.dependency_overrides.get(get_db)
    app.dependency_overrides[get_db] = _override_get_db

    db = TestingSessionLocal()
    dept_cse = Department(id=1, name="Computer Science and Engineering", code="CSE")
    dept_it = Department(id=2, name="Information Technology", code="IT")
    db.add_all([dept_cse, dept_it])

    admin = User(
        id=1,
        username="nec_admin",
        institutional_id="NEC-ADMIN-001",
        full_name="System Admin",
        email="admin@nandhaengg.org",
        hashed_password=get_password_hash("Admin@123"),
        role="Administrator",
        designation="Institutional Administrator",
        is_active=True,
    )
    hod_cse = User(
        id=2,
        username="hod_cse",
        institutional_id="NEC-CSE-HOD-01",
        full_name="CSE HOD",
        email="hod.cse@nandhaengg.org",
        hashed_password=get_password_hash("Hod@123"),
        role="Department HOD",
        designation="Professor",
        department_id=1,
        is_active=True,
    )
    principal = User(
        id=3,
        username="principal_nec",
        institutional_id="NEC-PRIN-001",
        full_name="Dr. Principal",
        email="principal@nandhaengg.org",
        hashed_password=get_password_hash("Prin@123"),
        role="Principal",
        designation="Principal",
        is_active=True,
    )
    staff_cse = User(
        id=4,
        username="staff_cse",
        full_name="CSE Faculty",
        email="staff.cse@nandhaengg.org",
        hashed_password=get_password_hash("Staff@123"),
        role="Viewer",
        department_id=1,
        is_active=True,
    )
    staff_it = User(
        id=5,
        username="staff_it",
        full_name="IT Faculty",
        email="staff.it@nandhaengg.org",
        hashed_password=get_password_hash("Staff@123"),
        role="Faculty Mentor",
        department_id=2,
        is_active=True,
    )
    db.add_all([admin, hod_cse, principal, staff_cse, staff_it])
    db.commit()
    db.close()

    def _auth_header(user_id: int, username: str, role: str):
        token = create_access_token({"sub": username, "id": user_id, "role": role})
        return {"Authorization": f"Bearer {token}"}

    try:
        with TestClient(app) as client:
            yield {
                "client": client,
                "SessionLocal": TestingSessionLocal,
                "storage_dir": storage_dir,
                "headers": {
                    "admin": _auth_header(1, "nec_admin", "Administrator"),
                    "hod_cse": _auth_header(2, "hod_cse", "Department HOD"),
                    "principal": _auth_header(3, "principal_nec", "Principal"),
                    "staff_cse": _auth_header(4, "staff_cse", "Viewer"),
                    "staff_it": _auth_header(5, "staff_it", "Faculty Mentor"),
                },
            }
    finally:
        if prev_override is not None:
            app.dependency_overrides[get_db] = prev_override
        else:
            app.dependency_overrides.pop(get_db, None)


def test_reporters_include_principal_and_role_field(verif_env):
    client = verif_env["client"]
    res = client.get("/api/staff-verification/reporters", headers=verif_env["headers"]["staff_cse"])
    assert res.status_code == 200
    data = res.json()
    usernames = {r["name"] for r in data}
    assert "CSE HOD" in usernames
    assert "Dr. Principal" in usernames
    assert "System Admin" in usernames
    hod_row = next(r for r in data if r["name"] == "CSE HOD")
    assert hod_row["designation"] == "Professor"
    assert hod_row["role"] == "Department HOD"


def test_full_submission_document_reject_resubmit_and_verify_flow(verif_env):
    client = verif_env["client"]
    staff_headers = verif_env["headers"]["staff_cse"]
    admin_headers = verif_env["headers"]["admin"]

    # Initially unsubmitted
    me_res = client.get("/api/staff-verification/me", headers=staff_headers)
    assert me_res.status_code == 200
    assert me_res.json()["has_submission"] is False

    # Reject mismatched magic bytes (PNG bytes in .pdf filename)
    bad_upload = client.post(
        "/api/staff-verification",
        headers=staff_headers,
        data={
            "employee_id": "NEC-CSE-FAC-099",
            "official_email": "staff.cse+work@nandhaengg.org",
            "department_id": "1",
            "designation": "Assistant Professor",
        },
        files={"document": ("fake.pdf", b"\x89PNG\r\n\x1a\n1234", "application/pdf")},
    )
    assert bad_upload.status_code == 400

    # Valid upload even with application/octet-stream (Capacitor/Android file picker)
    jpg_bytes = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01"
    submit_res = client.post(
        "/api/staff-verification",
        headers=staff_headers,
        data={
            "employee_id": "NEC-CSE-FAC-099",
            "official_email": "staff.cse+work@nandhaengg.org",
            "department_id": "1",
            "designation": "Assistant Professor",
            "reporting_to_user_id": "2",
        },
        files={"document": ("id_card.jpg", jpg_bytes, "application/octet-stream")},
    )
    assert submit_res.status_code == 200
    verif = submit_res.json()["verification"]
    verif_id = verif["id"]
    assert verif["verification_status"] == "PENDING"
    assert verif["has_document"] is True
    assert verif["reporting_to_name"] == "CSE HOD"

    # Document download uses image/jpeg for .jpg
    doc_res = client.get(f"/api/staff-verification/{verif_id}/document", headers=admin_headers)
    assert doc_res.status_code == 200
    assert doc_res.headers["content-type"].startswith("image/jpeg")

    # Mark under review
    rev_res = client.post(f"/api/staff-verification/{verif_id}/review", headers=admin_headers)
    assert rev_res.status_code == 200
    assert rev_res.json()["status"] == "UNDER_REVIEW"

    # Reject with reason
    rej_res = client.post(
        f"/api/staff-verification/{verif_id}/reject",
        headers=admin_headers,
        json={"rejection_reason": "Upload clearer ID photo"},
    )
    assert rej_res.status_code == 200
    assert rej_res.json()["status"] == "REJECTED"

    # Resubmit clears verified_by, verified_at, rejection_reason and cleans old file
    pdf_bytes = b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\n"
    resubmit_res = client.post(
        "/api/staff-verification",
        headers=staff_headers,
        data={
            "employee_id": "NEC-CSE-FAC-099",
            "official_email": "staff.cse@nandhaengg.org",
            "department_id": "1",
            "designation": "Assistant Professor",
            "reporting_to_user_id": "2",
        },
        files={"document": ("id_card_v2.pdf", pdf_bytes, "application/pdf")},
    )
    assert resubmit_res.status_code == 200
    resub = resubmit_res.json()["verification"]
    assert resub["verification_status"] == "PENDING"
    assert resub["rejection_reason"] is None
    assert resub["verified_by"] is None
    assert resub["verified_at"] is None
    assert len(list(Path(verif_env["storage_dir"]).iterdir())) == 1

    # Verify approves, syncs role from Viewer -> Staff, and blocks reverting to UNDER_REVIEW
    verify_res = client.post(f"/api/staff-verification/{verif_id}/verify", headers=admin_headers)
    assert verify_res.status_code == 200
    assert verify_res.json()["status"] == "VERIFIED"
    assert verify_res.json()["verification"]["verified_by_name"] == "System Admin"

    downgrade_res = client.post(f"/api/staff-verification/{verif_id}/review", headers=admin_headers)
    assert downgrade_res.status_code == 400

    resubmit_after_verify = client.post(
        "/api/staff-verification",
        headers=staff_headers,
        data={
            "employee_id": "NEC-CSE-FAC-099",
            "official_email": "staff.cse@nandhaengg.org",
            "department_id": "1",
            "designation": "Assistant Professor",
        },
    )
    assert resubmit_after_verify.status_code == 400

    db = verif_env["SessionLocal"]()
    try:
        u = db.query(User).filter(User.id == 4).first()
        assert u.role == "Staff"
        assert u.institutional_id == "NEC-CSE-FAC-099"
        assert u.reporting_manager_id == 2
    finally:
        db.close()


def test_employee_id_collision_and_hod_department_scoping(verif_env):
    client = verif_env["client"]
    cse_headers = verif_env["headers"]["staff_cse"]
    it_headers = verif_env["headers"]["staff_it"]
    hod_cse_headers = verif_env["headers"]["hod_cse"]
    admin_headers = verif_env["headers"]["admin"]

    # Staff cannot claim another user's institutional_id (NEC-ADMIN-001)
    collision_res = client.post(
        "/api/staff-verification",
        headers=cse_headers,
        data={
            "employee_id": "nec-admin-001",
            "official_email": "staff.cse@nandhaengg.org",
            "department_id": "1",
            "designation": "Assistant Professor",
        },
    )
    assert collision_res.status_code == 400

    # CSE and IT staff submit their own records
    r1 = client.post(
        "/api/staff-verification",
        headers=cse_headers,
        data={
            "employee_id": "NEC-CSE-010",
            "official_email": "staff.cse@nandhaengg.org",
            "department_id": "1",
            "designation": "Assistant Professor",
        },
    )
    assert r1.status_code == 200
    cse_verif_id = r1.json()["verification"]["id"]

    r2 = client.post(
        "/api/staff-verification",
        headers=it_headers,
        data={
            "employee_id": "NEC-IT-010",
            "official_email": "staff.it@nandhaengg.org",
            "department_id": "2",
            "designation": "Faculty Mentor",
        },
    )
    assert r2.status_code == 200
    it_verif_id = r2.json()["verification"]["id"]

    # CSE HOD sees only CSE record; Admin sees both
    hod_list = client.get("/api/staff-verification/all", headers=hod_cse_headers)
    assert hod_list.status_code == 200
    hod_ids = {row["id"] for row in hod_list.json()}
    assert cse_verif_id in hod_ids
    assert it_verif_id not in hod_ids

    # CSE HOD cannot verify IT staff outside their department
    cross_dept_verify = client.post(
        f"/api/staff-verification/{it_verif_id}/verify",
        headers=hod_cse_headers,
    )
    assert cross_dept_verify.status_code == 403

    admin_list = client.get("/api/staff-verification/all", headers=admin_headers)
    assert admin_list.status_code == 200
    admin_ids = {row["id"] for row in admin_list.json()}
    assert {cse_verif_id, it_verif_id}.issubset(admin_ids)
