import datetime
import sys
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from backend.database import Base, get_db
from backend.models import AdminSession, PasswordResetOTP, User
from backend.routes.auth import get_password_hash, router as auth_router

_app = FastAPI()
_app.include_router(auth_router, prefix="/api")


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

    _app.dependency_overrides[get_db] = _override_get_db

    db = TestingSessionLocal()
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
        role="Faculty",
        hashed_password=get_password_hash("OldPass@123"),
        date_of_birth=None,
        is_active=True,
    )
    db.add_all([staff_with_dob, staff_without_dob])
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

    with TestClient(_app) as client:
        yield client, TestingSessionLocal

    _app.dependency_overrides.clear()
    engine.dispose()


def test_forgot_password_all_stages_end_to_end(isolated_client, monkeypatch):
    client, SessionMaker = isolated_client
    captured = {}

    def _fake_send_otp(recipient, otp, request_id=None, purpose="password_reset"):
        captured["recipient"] = recipient
        captured["otp"] = otp
        captured["purpose"] = purpose
        return True, "SMTP_ACCEPTED", "msg-test-1"

    monkeypatch.setattr(
        "backend.routes.auth._get_user_dept_scope",
        lambda db, user: {
            "authorized_department_ids": [],
            "authorized_department_codes": [],
            "staff_verification_status": "NOT_SUBMITTED",
            "institutional_id": getattr(user, "institutional_id", None),
            "designation": getattr(user, "designation", None),
        },
    )
    monkeypatch.setitem(
        sys.modules,
        "backend.services.email_service",
        SimpleNamespace(send_fast_otp_email=_fake_send_otp),
    )
    monkeypatch.setitem(
        sys.modules,
        "backend.services.email_notifications",
        SimpleNamespace(notify_password_changed=lambda **kwargs: None),
    )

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

    # Stage 1 success (using username + DD/MM/YYYY format like LoginPage)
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


def test_forgot_password_verify_dob_flow_end_to_end(isolated_client, monkeypatch):
    client, _ = isolated_client
    monkeypatch.setattr(
        "backend.routes.auth._get_user_dept_scope",
        lambda db, user: {
            "authorized_department_ids": [],
            "authorized_department_codes": [],
            "staff_verification_status": "NOT_SUBMITTED",
            "institutional_id": getattr(user, "institutional_id", None),
            "designation": getattr(user, "designation", None),
        },
    )
    monkeypatch.setitem(
        sys.modules,
        "backend.services.email_notifications",
        SimpleNamespace(notify_password_changed=lambda **kwargs: None),
    )

    # Privileged user without DOB is rejected cleanly (403)
    no_dob = client.post(
        "/api/auth/forgot-password/verify-dob",
        json={
            "identifier": "faculty.nodob@nandhaengg.org",
            "date_of_birth": "1995-06-15",
        },
    )
    assert no_dob.status_code == 403

    # Wrong DOB is rejected (400)
    wrong_dob = client.post(
        "/api/auth/forgot-password/verify-dob",
        json={
            "identifier": "NEC-FAC-TEST-01",
            "date_of_birth": "1995-06-16",
        },
    )
    assert wrong_dob.status_code == 400

    # Stage 1: Verify Staff ID / Email + DOB -> returns reset_token
    verify_dob_res = client.post(
        "/api/auth/forgot-password/verify-dob",
        json={
            "identifier": "faculty.test@nandhaengg.org",
            "name": "faculty.test@nandhaengg.org",
            "date_of_birth": "1995-06-15",
        },
    )
    assert verify_dob_res.status_code == 200, verify_dob_res.text
    reset_token = verify_dob_res.json()["reset_token"]
    assert reset_token

    # Stage 2: Reset password with token
    reset_res = client.post(
        "/api/auth/forgot-password/reset",
        json={
            "identifier": "faculty.test@nandhaengg.org",
            "otp": reset_token,
            "reset_token": reset_token,
            "new_password": "DobResetPass@2026",
        },
    )
    assert reset_res.status_code == 200, reset_res.text
    assert reset_res.json()["success"] is True

    # Stage 3: Sign in with new password
    login_res = client.post(
        "/api/auth/login",
        json={"username": "faculty.test", "password": "DobResetPass@2026"},
    )
    assert login_res.status_code == 200, login_res.text
    assert "access_token" in login_res.json()
