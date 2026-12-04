import datetime
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from backend.database import Base, get_db
from backend.main import app
from backend.models import AdminSession, PasswordResetOTP, User
from backend.routes.auth import get_password_hash


@pytest.fixture()
def isolated_client(tmp_path):
    db_file = tmp_path / "forgot_password_test.db"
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

    app.dependency_overrides[get_db] = _override_get_db

    db = TestingSessionLocal()
    admin_user = User(
        username="admin.tester",
        institutional_id="NEC-ADM-TEST-01",
        email="admin.tester@nandhaengg.org",
        full_name="Admin Tester",
        role="Admin",
        hashed_password=get_password_hash("AdminPass@123"),
        is_active=True,
    )
    staff_with_dob = User(
        username="faculty.test",
        institutional_id="NEC-FAC-TEST-01",
        email="faculty.test@nandhaengg.org",
        full_name="Faculty Test",
        role="Faculty",
        hashed_password=get_password_hash("OldPass@123"),
        date_of_birth=datetime.date(1995, 6, 15),
        is_active=True,
        require_password_change=True,
    )
    staff_without_dob = User(
        username="faculty.nodob",
        institutional_id="NEC-FAC-TEST-02",
        email="faculty.nodob@nandhaengg.org",
        full_name="Faculty No DOB",
        role="Faculty Mentor",
        hashed_password=get_password_hash("OldPass@123"),
        date_of_birth=None,
        is_active=True,
    )
    db.add_all([admin_user, staff_with_dob, staff_without_dob])
    db.commit()
    db.refresh(staff_with_dob)

    active_session = AdminSession(
        user_id=staff_with_dob.id,
        session_id="old-session-id-123",
        token_hash="old-token-hash-123",
        expires_at=datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(days=1),
    )
    db.add(active_session)
    db.commit()
    db.close()

    with TestClient(app) as client:
        yield client, TestingSessionLocal

    app.dependency_overrides.clear()
    engine.dispose()


def test_forgot_password_all_stages_end_to_end(isolated_client):
    client, SessionMaker = isolated_client
    captured = {}

    def _fake_send_otp(recipient, otp, request_id=None, purpose="password_reset"):
        captured["recipient"] = recipient
        captured["otp"] = otp
        captured["purpose"] = purpose
        return True, "SMTP_ACCEPTED", "msg-test-1"

    # Stage 1 negative checks
    bad_fmt = client.post(
        "/api/auth/forgot-password/request",
        json={
            "institutional_id": "NEC-FAC-TEST-01",
            "email": "faculty.test@nandhaengg.org",
            "date_of_birth": "invalid-date",
        },
    )
    assert bad_fmt.status_code == 400

    no_dob = client.post(
        "/api/auth/forgot-password/request",
        json={
            "institutional_id": "faculty.nodob",
            "email": "faculty.nodob@nandhaengg.org",
            "date_of_birth": "1995-06-15",
        },
    )
    assert no_dob.status_code == 400
    assert "Date of Birth is not registered" in no_dob.json()["detail"]

    wrong_dob = client.post(
        "/api/auth/forgot-password/request",
        json={
            "institutional_id": "NEC-FAC-TEST-01",
            "email": "faculty.test@nandhaengg.org",
            "date_of_birth": "1995-06-16",
        },
    )
    assert wrong_dob.status_code == 400

    # Stage 1 success (using username + YYYY-MM-DD sent by frontend)
    with patch("backend.services.email_service.send_fast_otp_email", side_effect=_fake_send_otp):
        req_res = client.post(
            "/api/auth/forgot-password/request",
            json={
                "institutional_id": "faculty.test",
                "email": "faculty.test@nandhaengg.org",
                "date_of_birth": "1995-06-15",
            },
        )
    assert req_res.status_code == 200, req_res.text
    assert req_res.json()["success"] is True
    assert len(captured["otp"]) == 6
    assert captured["recipient"] == "faculty.test@nandhaengg.org"

    # Stage 2: wrong ID mismatch, wrong OTP, then valid OTP (tests SQLite naive expires_at)
    mismatch_res = client.post(
        "/api/auth/forgot-password/verify",
        json={
            "institutional_id": "other.user",
            "email": "faculty.test@nandhaengg.org",
            "otp": captured["otp"],
        },
    )
    assert mismatch_res.status_code == 400

    wrong_otp_res = client.post(
        "/api/auth/forgot-password/verify",
        json={
            "institutional_id": "faculty.test",
            "email": "faculty.test@nandhaengg.org",
            "otp": "000000" if captured["otp"] != "000000" else "999999",
        },
    )
    assert wrong_otp_res.status_code == 400

    verify_res = client.post(
        "/api/auth/forgot-password/verify",
        json={
            "institutional_id": "faculty.test",
            "email": "faculty.test@nandhaengg.org",
            "otp": captured["otp"],
        },
    )
    assert verify_res.status_code == 200, verify_res.text
    reset_token = verify_res.json()["reset_token"]
    assert reset_token

    # Stage 3: reject < 8 chars, reject same password, accept valid >= 8 chars
    short_pw_res = client.post(
        "/api/auth/forgot-password/reset",
        json={
            "institutional_id": "faculty.test",
            "email": "faculty.test@nandhaengg.org",
            "otp": reset_token,
            "new_password": "short",
        },
    )
    assert short_pw_res.status_code == 400

    same_pw_res = client.post(
        "/api/auth/forgot-password/reset",
        json={
            "institutional_id": "faculty.test",
            "email": "faculty.test@nandhaengg.org",
            "otp": reset_token,
            "new_password": "OldPass@123",
        },
    )
    assert same_pw_res.status_code == 400

    with patch("backend.services.email_notifications.notify_password_changed"):
        reset_res = client.post(
            "/api/auth/forgot-password/reset",
            json={
                "institutional_id": "faculty.test",
                "email": "faculty.test@nandhaengg.org",
                "otp": reset_token,
                "new_password": "NewSecurePass@2026",
            },
        )
    assert reset_res.status_code == 200, reset_res.text
    assert reset_res.json()["success"] is True

    # Verify old session revoked & OTP marked used
    db = SessionMaker()
    otp_row = db.query(PasswordResetOTP).first()
    assert otp_row.is_used is True
    sess_row = db.query(AdminSession).first()
    assert sess_row.revoked_at is not None
    db.close()

    # Stage 4: old password rejected, new password logs in cleanly
    old_login = client.post(
        "/api/auth/login",
        json={"username": "NEC-FAC-TEST-01", "password": "OldPass@123"},
    )
    assert old_login.status_code == 401

    new_login = client.post(
        "/api/auth/login",
        json={"username": "NEC-FAC-TEST-01", "password": "NewSecurePass@2026"},
    )
    assert new_login.status_code == 200, new_login.text
    assert "access_token" in new_login.json()


def test_new_staff_created_and_forgot_password_flow(isolated_client):
    client, _ = isolated_client

    # Staff without DOB (including Faculty Mentor) cannot self-seed DOB
    no_dob = client.post(
        "/api/auth/forgot-password/verify-dob",
        json={
            "identifier": "faculty.nodob@nandhaengg.org",
            "date_of_birth": "1995-06-15",
        },
    )
    assert no_dob.status_code == 403

    # Log in as Admin and create a brand-new staff member with DOB
    adm_login = client.post(
        "/api/auth/login",
        json={"username": "admin.tester", "password": "AdminPass@123"},
    )
    assert adm_login.status_code == 200, adm_login.text
    adm_token = adm_login.json()["access_token"]

    with patch("backend.services.email_service.send_email", return_value=True):
        create_res = client.post(
            "/api/admin/staff",
            headers={"Authorization": f"Bearer {adm_token}"},
            json={
                "institutional_id": "NEC-NEW-STF-77",
                "full_name": "New Staff Member",
                "username": "new.staff77",
                "email": "new.staff77@nandhaengg.org",
                "phone_number": "9876543210",
                "role": "Faculty Mentor",
                "date_of_birth": "1992-04-21",
                "password": "InitStaffPass@1",
                "is_active": True,
            },
        )
    assert create_res.status_code == 200, create_res.text

    # Stage 1: New staff verifies Staff ID / Email + DOB via LoginPage endpoint
    verify_dob_res = client.post(
        "/api/auth/forgot-password/verify-dob",
        json={
            "identifier": "new.staff77@nandhaengg.org",
            "name": "new.staff77@nandhaengg.org",
            "date_of_birth": "1992-04-21",
        },
    )
    assert verify_dob_res.status_code == 200, verify_dob_res.text
    reset_token = verify_dob_res.json()["reset_token"]
    assert reset_token

    # Stage 2: New staff sets a new password
    with patch("backend.services.email_notifications.notify_password_changed"):
        reset_res = client.post(
            "/api/auth/forgot-password/reset",
            json={
                "identifier": "new.staff77@nandhaengg.org",
                "otp": reset_token,
                "reset_token": reset_token,
                "new_password": "FreshStaffPass@2026",
            },
        )
    assert reset_res.status_code == 200, reset_res.text
    assert reset_res.json()["success"] is True

    # Stage 3: New staff logs in with the new password (old password rejected)
    old_try = client.post(
        "/api/auth/login",
        json={"username": "NEC-NEW-STF-77", "password": "InitStaffPass@1"},
    )
    assert old_try.status_code == 401

    login_res = client.post(
        "/api/auth/login",
        json={"username": "new.staff77", "password": "FreshStaffPass@2026"},
    )
    assert login_res.status_code == 200, login_res.text
    assert "access_token" in login_res.json()
