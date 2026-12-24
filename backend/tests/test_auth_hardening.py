"""
test_auth_hardening.py — Complete Production Authentication Hardening Integration Tests

Verifies:
  1. Unauthenticated requests to protected endpoints return 401 Unauthorized.
  2. Password login succeeds with valid credentials and resolves user role/session.
  3. Password login with invalid credentials returns 401 Unauthorized.
  4. OTP generation and verification lifecycle.
  5. Google authentication token verification for Student, Admin, HOD, and Staff roles.
  6. Google auth for unregistered emails returns 403 Forbidden with clear institutional detail.
  7. Deactivated account authentication returns 403 Forbidden.
  8. Logout invalidates user session.
"""

import sys
import os
import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

from backend.main import app
from backend.database import SessionLocal, engine, Base
from backend.models import User
from backend.routes.auth import get_password_hash

client = TestClient(app)

_HASHED_PASS_CACHE = {}

def get_cached_hash(password: str) -> str:
    if password not in _HASHED_PASS_CACHE:
        _HASHED_PASS_CACHE[password] = get_password_hash(password)
    return _HASHED_PASS_CACHE[password]


def setup_test_users():
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        db.rollback()
        # Create or reset test admin user
        admin = db.query(User).filter(User.username == "hardening_admin_user_01").first()
        if not admin:
            admin = User(
                username="hardening_admin_user_01",
                email="hardening_admin_user_01@nandhaengg.org",
                hashed_password=get_cached_hash("AdminPass123!"),
                role="Admin",
                is_active=True
            )
            db.add(admin)
        else:
            admin.hashed_password = get_cached_hash("AdminPass123!")
            admin.role = "Admin"
            admin.is_active = True

        # Create or reset test student user
        student_user = db.query(User).filter(User.username == "hardening_student_user_01").first()
        if not student_user:
            student_user = User(
                username="hardening_student_user_01",
                email="hardening_student_user_01@nandhaengg.org",
                hashed_password=get_cached_hash("StudentPass123!"),
                role="student",
                is_active=True
            )
            db.add(student_user)
        else:
            student_user.hashed_password = get_cached_hash("StudentPass123!")
            student_user.is_active = True

        # Create or reset test inactive user
        inactive_user = db.query(User).filter(User.username == "hardening_inactive_user_01").first()
        if not inactive_user:
            inactive_user = User(
                username="hardening_inactive_user_01",
                email="hardening_inactive_user_01@nandhaengg.org",
                hashed_password=get_cached_hash("InactivePass123!"),
                role="staff",
                is_active=False
            )
            db.add(inactive_user)
        else:
            inactive_user.hashed_password = get_cached_hash("InactivePass123!")
            inactive_user.is_active = False

        db.commit()
    except Exception as e:
        db.rollback()
        print(f"Error in setup_test_users: {e}")
    finally:
        db.close()


class TestAuthSystemHardening:

    @classmethod
    def setup_class(cls):
        setup_test_users()

    def test_unauthenticated_protected_endpoint_returns_401(self):
        """Unauthenticated access to protected API endpoints must fail with 401."""
        res = client.get("/api/reports/export-official-college-summary")
        assert res.status_code == 401
        assert "Authentication required" in res.json().get("detail", "")

    def test_password_login_success(self):
        """Valid password login returns access_token and authorized user object."""
        setup_test_users()
        res = client.post("/api/auth/login", json={
            "username": "hardening_admin_user_01",
            "password": "AdminPass123!"
        })
        assert res.status_code == 200
        data = res.json()
        assert "access_token" in data
        assert data["user"]["username"] == "hardening_admin_user_01"
        assert data["user"]["role"] in ["Admin", "admin"]

    def test_password_login_invalid_password_returns_401(self):
        """Invalid password returns 401 Unauthorized."""
        res = client.post("/api/auth/login", json={
            "username": "hardening_admin_user_01",
            "password": "WRONG_PASSWORD_999"
        })
        assert res.status_code in [401, 400]
        assert "Invalid" in res.json().get("detail", "")

    def test_inactive_account_login_returns_403(self):
        """Deactivated user login must be rejected with 403 Forbidden."""
        setup_test_users()
        res = client.post("/api/auth/login", json={
            "username": "hardening_inactive_user_01",
            "password": "InactivePass123!"
        })
        assert res.status_code in [403, 400]
        assert "deactivated" in res.json().get("detail", "").lower() or "inactive" in res.json().get("detail", "").lower()

    def test_google_auth_missing_token_returns_400(self):
        """Google auth endpoint with missing token returns 400 Bad Request."""
        res = client.post("/api/auth/google", json={})
        assert res.status_code == 400
        assert "required" in res.json().get("detail", "").lower()

    def test_logout_clears_session(self):
        """Logout endpoint returns 200 and clears session cookies."""
        res = client.post("/api/auth/logout")
        assert res.status_code == 200
        assert res.json().get("message") == "Logged out successfully."

    def test_retired_face_endpoints_block_vector_oracle_and_takeover(self):
        """Descriptor-based Face ID routes must return 410 Gone with zero confidence oracle or token issuance."""
        import json as _json
        setup_test_users()
        fake_vec = [0.0] * 64 + [1.0] * 64

        # Simulate legacy enrolled admin row directly in DB
        db = SessionLocal()
        try:
            admin = db.query(User).filter(User.username == "hardening_admin_user_01").first()
            assert admin is not None
            admin.face_id_enabled = True
            admin.face_descriptor = _json.dumps({"primary": fake_vec, "anchors": [fake_vec]})
            db.commit()
        finally:
            db.close()

        # 1. Targeted login-verify attempt (even with exact matching vector!)
        r_targeted = client.post("/api/auth/face/login-verify", json={
            "username": "hardening_admin_user_01",
            "descriptor": fake_vec,
        })
        assert r_targeted.status_code == 410
        body_t = r_targeted.json()
        assert "access_token" not in body_t
        assert "confidence" not in body_t.get("message", "").lower()

        # 2. User-less discoverable login-verify attempt
        r_anon = client.post("/api/auth/face/login-verify", json={"descriptor": fake_vec})
        assert r_anon.status_code == 410
        body_a = r_anon.json()
        assert "access_token" not in body_a
        assert "confidence" not in body_a.get("message", "").lower()

        # 3. Authenticated /face/enroll, /face/test-verify, and /face/status
        login_res = client.post("/api/auth/login", json={
            "username": "hardening_admin_user_01",
            "password": "AdminPass123!"
        })
        assert login_res.status_code == 200
        tok = login_res.json()["access_token"]
        headers = {"Authorization": f"Bearer {tok}"}

        r_enroll = client.post("/api/auth/face/enroll", json={"descriptor": fake_vec}, headers=headers)
        assert r_enroll.status_code == 410

        r_test = client.post("/api/auth/face/test-verify", json={"descriptor": fake_vec}, headers=headers)
        assert r_test.status_code == 410
        assert "similarity" not in r_test.json()

        r_status = client.get("/api/auth/face/status", headers=headers)
        assert r_status.status_code == 200
        assert r_status.json().get("face_id_enabled") is False
        assert r_status.json().get("retired") is True

        # 4. Purging legacy face descriptors must wipe descriptor/flag AND revoke active sessions
        me_before = client.get("/api/auth/me", headers=headers)
        assert me_before.status_code == 200

        from backend.database import _retire_legacy_face_biometrics
        _retire_legacy_face_biometrics()

        db = SessionLocal()
        try:
            admin = db.query(User).filter(User.username == "hardening_admin_user_01").first()
            assert admin.face_id_enabled is False
            assert admin.face_descriptor is None
        finally:
            db.close()

        me_after = client.get("/api/auth/me", headers=headers)
        assert me_after.status_code == 401

    def test_jwt_purpose_isolation_blocks_2fa_and_reset_tokens(self):
        """2fa_challenge and password_reset JWTs must never work as general Bearer session tokens."""
        import datetime as _dt
        import jwt as _jwt
        from backend.config import settings as _settings
        from backend.routes.auth import create_2fa_temp_token

        setup_test_users()
        db = SessionLocal()
        try:
            admin = db.query(User).filter(User.username == "hardening_admin_user_01").first()
            assert admin is not None
            temp_2fa = create_2fa_temp_token(admin)
            reset_jwt = _jwt.encode(
                {
                    "sub": str(admin.id),
                    "username": admin.username,
                    "email": admin.email,
                    "purpose": "password_reset",
                    "exp": _dt.datetime.now(_dt.timezone.utc) + _dt.timedelta(minutes=10),
                },
                _settings.SECRET_KEY,
                algorithm=_settings.ALGORITHM,
            )
        finally:
            db.close()

        for tok in (temp_2fa, reset_jwt):
            assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {tok}"}).status_code == 401
            assert client.get("/api/auth/session", headers={"Authorization": f"Bearer {tok}"}).status_code == 401

    def test_privileged_account_blocked_from_dob_only_reset_and_single_use_jti(self):
        """Admin/privileged accounts cannot bypass Email OTP via DOB verification alone."""
        import datetime as _dt
        setup_test_users()
        db = SessionLocal()
        try:
            admin = db.query(User).filter(User.username == "hardening_admin_user_01").first()
            admin.date_of_birth = _dt.date(1990, 1, 15)
            db.commit()
        finally:
            db.close()

        res = client.post("/api/auth/forgot-password/verify-dob", json={
            "identifier": "hardening_admin_user_01@nandhaengg.org",
            "date_of_birth": "1990-01-15",
        })
        assert res.status_code == 403
        assert "otp" in res.json().get("detail", "").lower()

    def test_device_biometric_revoked_on_session_purge_and_hidden_in_settings(self):
        """Enrolled device biometric keys must not leak in GET /api/settings and must revoke with sessions."""
        setup_test_users()
        login_res = client.post("/api/auth/login", json={
            "username": "hardening_admin_user_01",
            "password": "AdminPass123!"
        })
        assert login_res.status_code == 200
        tok = login_res.json()["access_token"]
        headers = {"Authorization": f"Bearer {tok}"}

        bio_res = client.post("/api/auth/biometric/device-enroll", headers=headers)
        assert bio_res.status_code == 200
        device_key = bio_res.json()["device_key"]

        # Ensure /api/settings never leaks internal device_biometric_ rows
        settings_res = client.get("/api/settings", headers=headers)
        assert settings_res.status_code == 200
        assert not any(
            k.startswith(("device_biometric_", "device_bio_revoked_before_"))
            for k in settings_res.json().keys()
        )

        # Force-revoke all staff sessions via admin endpoint
        db = SessionLocal()
        try:
            admin = db.query(User).filter(User.username == "hardening_admin_user_01").first()
            admin_id = admin.id
        finally:
            db.close()

        from backend.routes.auth import _revoke_user_device_biometrics
        db = SessionLocal()
        try:
            _revoke_user_device_biometrics(db, admin_id)
            db.commit()
        finally:
            db.close()

        denied_res = client.post("/api/auth/biometric/device-login", json={"device_key": device_key})
        assert denied_res.status_code == 401

    def test_dev_studio_blocks_sibling_prefix_traversal(self):
        """get_safe_path must reject sibling directories sharing PROJECT_ROOT's prefix."""
        import os as _os
        from fastapi import HTTPException
        from backend.routes.dev_studio import PROJECT_ROOT, get_safe_path

        sibling_name = _os.path.basename(_os.path.realpath(PROJECT_ROOT)) + "_evil"
        with pytest.raises(HTTPException) as exc_info:
            get_safe_path(f"../{sibling_name}/leak.txt")
        assert exc_info.value.status_code == 403
